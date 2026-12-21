// P-3 con el SDK REAL de Supabase (@supabase/supabase-js instalado por npm ci) y
// transporte simulado: solo se reemplaza globalThis.fetch ANTES de importar el
// handler. Sin el loader de memoria. Reproduce la prueba de aceptación de la
// auditoría de OpenAI: la cuenta se guarda en Auth y la respuesta se pierde
// (TypeError de red o HTTP 503), y el correo preexistente queda intacto.
//   node scripts/test-create-tenant-transport.mjs
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { LEGAL_VERSION } from '../src/legal/legal.ts'

const BASE = 'http://supabase.fake'
process.env.SUPABASE_URL = BASE
process.env.SUPABASE_SERVICE_ROLE_KEY = 'transport-test-only'
delete process.env.OWNER_EMAIL_VERIFICATION
// Espera de la segunda verificación (P-3). En producción vale el valor por defecto.
process.env.SIGNUP_RECHECK_DELAY_MS = '200'

// ── Backend falso: PostgREST y GoTrue admin, en memoria ──────────────────────
const S = {}
const reset = () => {
  S.users = new Map([['existing-user', { id: 'existing-user', email: 'existing@example.invalid', app_metadata: { provider: 'email' }, user_metadata: { name: 'Dueño existente' } }]])
  S.tables = { tenants: [{ id: 'existing', slug: 'existing-shop', name: 'Existente', created_at: '2026-05-01T00:00:00Z' }], profiles: [], services_catalog: [] }
  S.calls = []
  S.authCreate = 'ok' // ok | lost-after-save | 503-after-save | network-before | 503-before | late-save (guarda 50 ms después de cortar)
  S.authGet = 'ok' // ok | network | foreign (la cuenta no tiene la marca del intento)
  S.authGetSeq = [] // respuestas por GET, en orden (luego vale authGet): 'route-404' = 404 genérico sin código de usuario
  S.lateWrites = [] // escrituras de Auth que llegan tarde
  S.lateDelay = 50
  S.authDelete = 'ok' // ok | network
  S.loseAfterInsert = null // tabla: guarda y después pierde la respuesta
  S.tenantInsert = 'ok' // ok | cap (el trigger del tope por hora rechaza el INSERT: P0001 signup_rate_limited)
}
const json = (status, body, headers = {}) => new Response(body === undefined ? null : JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'x-supabase-api-version': '2024-01-01', ...headers },
})
const lost = () => { throw new TypeError('fetch failed') }
const snapshot = () => structuredClone({ users: [...S.users.values()], tables: S.tables })
const filtersOf = url => [...url.searchParams].filter(([k]) => !['select', 'columns', 'on_conflict'].includes(k))
  .map(([k, v]) => { const [op, ...rest] = v.split('.'); return { k, op, v: rest.join('.') } })
const matches = (row, fs) => fs.every(({ k, op, v }) => op === 'eq' ? String(row[k]) === v : op === 'gte' ? String(row[k]) >= v : true)

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url)
  const method = (init.method || 'GET').toUpperCase()
  const body = init.body ? JSON.parse(init.body) : undefined
  const headers = new Headers(init.headers)
  S.calls.push(`${method} ${url.pathname}`)
  assert.equal(url.origin, BASE, 'nunca sale del transporte simulado')

  // GoTrue admin
  if (url.pathname === '/auth/v1/admin/users' && method === 'POST') {
    if (S.authCreate === 'network-before') lost()
    if (S.authCreate === 'late-save') {
      // La solicitud llegó a Auth, pero la escritura se hace visible después de que
      // el cliente ya recibió el error de red (variante 1 de la auditoría).
      const original = structuredClone(body)
      S.lateWrites.push(new Promise(r => setTimeout(() => {
        S.users.set(original.id, { id: original.id, email: original.email, email_confirm: original.email_confirm, app_metadata: original.app_metadata ?? {}, user_metadata: original.user_metadata ?? {} })
        r()
      }, S.lateDelay)))
      lost()
    }
    if (S.authCreate === '503-before') return json(503, { message: 'upstream unavailable' })
    if (S.authCreate === '422-validation') return json(422, { code: 'validation_failed', message: 'Unable to validate email address: invalid format' })
    if ([...S.users.values()].some(u => u.email === body.email)) return json(422, { code: 'email_exists', message: 'A user with this email address has already been registered' })
    const user = { id: body.id ?? randomUUID(), email: body.email, email_confirm: body.email_confirm, app_metadata: body.app_metadata ?? {}, user_metadata: body.user_metadata ?? {} }
    S.users.set(user.id, user)
    if (S.authCreate === 'lost-after-save') lost()
    if (S.authCreate === '503-after-save') return json(503, { message: 'upstream timeout' })
    return json(200, user)
  }
  const userPath = url.pathname.match(/^\/auth\/v1\/admin\/users\/([^/]+)$/)
  if (userPath) {
    const id = decodeURIComponent(userPath[1])
    if (method === 'GET') {
      const mode = S.authGetSeq.length ? S.authGetSeq.shift() : S.authGet
      if (mode === 'route-404') return json(404, { message: 'Route not found' })
      if (mode === 'network') lost()
      if (mode === 'foreign' && S.users.has(id)) return json(200, { ...S.users.get(id), app_metadata: { provider: 'email' } })
      return S.users.has(id) ? json(200, S.users.get(id)) : json(404, { code: 'user_not_found', message: 'User not found' })
    }
    if (method === 'DELETE') {
      if (S.authDelete === 'network') lost()
      if (!S.users.has(id)) return json(404, { code: 'user_not_found', message: 'User not found' })
      S.users.delete(id)
      return json(200, {})
    }
  }

  // PostgREST
  const table = url.pathname.match(/^\/rest\/v1\/(\w+)$/)?.[1]
  if (table && S.tables[table]) {
    const rows = S.tables[table]
    const fs = filtersOf(url)
    const single = (headers.get('accept') || '').includes('vnd.pgrst.object')
    if (method === 'HEAD' || method === 'GET') {
      const found = rows.filter(r => matches(r, fs))
      if (method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-range': `*/${found.length}` } })
      if (single) return found.length === 1 ? json(200, found[0]) : json(406, { code: 'PGRST116', details: `The result contains ${found.length} rows`, hint: null, message: 'JSON object requested, multiple (or no) rows returned' })
      return json(200, found)
    }
    if (method === 'POST') {
      if (table === 'tenants' && S.tenantInsert === 'cap') return json(400, { code: 'P0001', details: null, hint: null, message: 'signup_rate_limited' })
      const incoming = (Array.isArray(body) ? body : [body]).map(r => ({ id: randomUUID(), ...(table === 'tenants' ? { created_at: new Date().toISOString() } : {}), ...r }))
      if (table === 'tenants' && incoming.some(r => rows.some(x => x.slug === r.slug))) return json(409, { code: '23505', message: 'duplicate key value violates unique constraint "tenants_slug_key"' })
      rows.push(...incoming)
      if (S.loseAfterInsert === table) lost()
      if ((headers.get('prefer') || '').includes('return=representation')) return json(201, single ? incoming[0] : incoming)
      return new Response(null, { status: 201 })
    }
    if (method === 'DELETE') {
      S.tables[table] = rows.filter(r => !matches(r, fs))
      return new Response(null, { status: 204 })
    }
  }
  throw new Error(`transporte simulado: ruta no prevista ${method} ${url.pathname}${url.search}`)
}

// El handler importa @supabase/supabase-js de verdad (sin loader).
// CREATE_TENANT_HANDLER=<ruta absoluta> corre los escenarios contra otra versión
// del handler (por ejemplo, la de producción) para comparar.
const { handler } = await import(process.env.CREATE_TENANT_HANDLER ?? '../netlify/functions/create-tenant.ts')

const setup = {
  version: 1, opening_time: '10:00', closing_time: '19:30', owner_mode: 'manager',
  services: [{ name: 'Corte', base_price: 12000, duration_min: 30 }],
  commission_rules: { resets_daily: true, rules: [
    { from_service: 1, to_service: 3, barber_pct: 50, owner_pct: 50 },
    { from_service: 4, to_service: 4, barber_pct: 100, owner_pct: 0 },
    { from_service: 5, to_service: null, barber_pct: 50, owner_pct: 50 },
  ] },
}
const request = { barberia_name: 'New synthetic shop', slug: 'new-shop', owner_name: 'Synthetic owner',
  owner_email: 'new@example.invalid', owner_password: 'test-only-password', contact_phone: '0000000000',
  setup, accept_terms: true, terms_version: LEGAL_VERSION }
const call = async (body = request) => {
  const r = await handler({ httpMethod: 'POST', body: JSON.stringify(body) })
  return { status: r.statusCode, body: JSON.parse(r.body) }
}
const accountsOf = email => [...S.users.values()].filter(u => u.email === email)
const shopsOf = slug => S.tables.tenants.filter(t => t.slug === slug)
const complete = (email = request.owner_email, slug = request.slug) => {
  const [u] = accountsOf(email)
  const [t] = shopsOf(slug)
  assert.ok(u && t, 'cuenta y barbería creadas')
  assert.equal(accountsOf(email).length, 1)
  assert.equal(shopsOf(slug).length, 1)
  assert.equal(u.app_metadata.signup_tenant_id, t.id, 'la cuenta apunta a su barbería')
  assert.ok(S.tables.profiles.some(p => p.user_id === u.id && p.tenant_id === t.id && p.role === 'owner'), 'perfil de dueño')
  assert.equal(S.tables.services_catalog.filter(s => s.tenant_id === t.id).length, 1, 'catálogo')
}
const nothingNew = () => {
  assert.equal(accountsOf(request.owner_email).length, 0, 'sin cuenta')
  assert.equal(shopsOf(request.slug).length, 0, 'sin barbería')
  assert.equal(S.tables.profiles.length, 0)
  assert.equal(S.tables.services_catalog.length, 0)
}
const existingIntact = before => {
  assert.deepEqual(S.users.get('existing-user'), before.users.find(u => u.id === 'existing-user'), 'la cuenta existente no cambia')
  assert.deepEqual(S.tables.tenants.find(t => t.id === 'existing'), before.tables.tenants.find(t => t.id === 'existing'))
}

let n = 0
// KEEP_GOING=1 lista todos los escenarios que fallan (para reproducir contra un commit anterior).
const failed = []
const run = async (name, fn) => {
  reset(); const before = snapshot()
  try { await fn(); existingIntact(before) } catch (err) {
    if (!process.env.KEEP_GOING) throw err
    failed.push(name); console.log('  ✗', name, '—', err.message.split('\n')[0]); return
  }
  n++; console.log('  ✓', name)
}

// ── Pruebas de aceptación de la auditoría ───────────────────────────────────
for (const [mode, label] of [['lost-after-save', 'TypeError de red'], ['503-after-save', 'HTTP 503']]) {
  await run(`Auth guarda la cuenta y la respuesta se pierde (${label}): se verifica por id y marca y el alta se completa`, async () => {
    S.authCreate = mode
    const r = await call()
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.ok(S.calls.some(c => c.startsWith('GET /auth/v1/admin/users/')), 'verifica la cuenta por su id')
    complete()
    // Reintento: el mismo pedido choca con su enlace; con otro enlace, con su correo.
    // En ambos casos 409 con su motivo, nada se borra y el alta sigue completa.
    S.authCreate = 'ok'
    const same = await call()
    assert.equal(same.status, 409)
    assert.equal(same.body.reason, 'slug_taken')
    const otherSlug = await call({ ...request, slug: 'other-shop' })
    assert.equal(otherSlug.status, 409)
    assert.equal(otherSlug.body.reason, 'email_taken')
    assert.ok(!S.calls.some(c => c.startsWith('DELETE')), 'nada se borra')
    complete()
  })
  await run(`Auth guarda la cuenta, se pierde la respuesta (${label}) y tampoco se puede verificar: referencia, sin borrar ni prometer que no quedó nada`, async () => {
    S.authCreate = mode
    S.authGet = 'network'
    const r = await call()
    assert.equal(r.status, 500)
    assert.equal(r.body.reason, 'support')
    assert.match(r.body.reference, /^[0-9a-f-]{36}$/)
    assert.doesNotMatch(r.body.error, /No se guardó nada/)
    const [u] = accountsOf(request.owner_email)
    assert.equal(u.app_metadata.signup_attempt_id, r.body.reference, 'la referencia identifica la cuenta pendiente')
    assert.ok(!S.calls.some(c => c.startsWith('DELETE')), 'sin resultado confirmado no se borra nada')
    // Reintento: correo ya registrado → guía, la cuenta pendiente queda intacta para soporte.
    S.authCreate = 'ok'; S.authGet = 'ok'
    const again = await call()
    assert.equal(again.status, 409)
    assert.equal(again.body.reason, 'email_taken')
    assert.equal(accountsOf(request.owner_email).length, 1)
  })
}
await run('La cuenta encontrada por id no tiene la marca de este intento: no se reanuda, no se borra, referencia a soporte', async () => {
  S.authCreate = 'lost-after-save'
  S.authGet = 'foreign'
  const r = await call()
  assert.equal(r.status, 500)
  assert.equal(r.body.reason, 'support')
  assert.match(r.body.reference, /^[0-9a-f-]{36}$/)
  assert.ok(!S.calls.some(c => c.startsWith('DELETE') || c === 'POST /rest/v1/tenants'), 'ni limpieza ni reanudación')
  assert.equal(accountsOf(request.owner_email).length, 1)
  assert.equal(S.calls.filter(c => c.startsWith('GET /auth/v1/admin/users/')).length, 1, 'una cuenta sin la marca no se vuelve a consultar')
})
const gets = () => S.calls.filter(c => c.startsWith('GET /auth/v1/admin/users/')).length
const supportWithoutPromise = r => {
  assert.equal(r.status, 500)
  assert.equal(r.body.reason, 'support')
  assert.match(r.body.reference, /^[0-9a-f-]{36}$/)
  assert.doesNotMatch(r.body.error, /No se guardó nada/, 'no asegura que no se guardó nada')
}
for (const [mode, label] of [['network-before', 'TypeError antes de llegar'], ['503-before', 'HTTP 503 sin guardar']]) {
  // El servidor no puede distinguir este caso de una escritura tardía solo por
  // las consultas negativas (auditoría OpenAI 9840fec): referencia, nunca "no se guardó nada".
  await run(`Auth no guardó (${label}): dos consultas negativas no prueban ausencia → referencia; el reintento funciona`, async () => {
    S.authCreate = mode
    const r = await call()
    supportWithoutPromise(r)
    assert.equal(gets(), 2, 'exactamente dos verificaciones')
    assert.ok(!S.calls.some(c => c.startsWith('DELETE')), 'nada se borra')
    nothingNew()
    S.authCreate = 'ok'
    assert.equal((await call()).status, 200)
    complete()
  })
}

// ── P-3 · variantes de la auditoría final de OpenAI (9840fec) ──────────────
await run('Variante 1: Auth guarda tarde y la primera consulta da 404 user_not_found → la segunda confirma y el alta se completa una sola vez', async () => {
  S.authCreate = 'late-save'
  const r = await call()
  await Promise.all(S.lateWrites)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(gets(), 2, 'segunda verificación acotada')
  assert.equal(S.calls.filter(c => c === 'POST /auth/v1/admin/users').length, 1, 'no se vuelve a crear la cuenta')
  assert.equal(S.calls.filter(c => c === 'POST /rest/v1/tenants').length, 1, 'continúa una sola vez')
  complete()
  S.authCreate = 'ok'
  const again = await call({ ...request, slug: 'other-shop' })
  assert.equal(again.status, 409)
  assert.equal(again.body.reason, 'email_taken')
  complete()
})
await run('Variante 1 tardía: la escritura llega después de la segunda consulta → referencia, sin asegurar nada; la cuenta queda marcada para soporte', async () => {
  S.authCreate = 'late-save'
  S.lateDelay = 600
  const r = await call()
  supportWithoutPromise(r)
  assert.equal(gets(), 2, 'no más de dos verificaciones')
  assert.ok(!S.calls.some(c => c.startsWith('DELETE')), 'nada se borra')
  await Promise.all(S.lateWrites)
  const [u] = accountsOf(request.owner_email)
  assert.equal(u.app_metadata.signup_attempt_id, r.body.reference, 'la referencia identifica la cuenta tardía')
  assert.equal(shopsOf(request.slug).length, 0)
  S.authCreate = 'ok'
  const again = await call()
  assert.equal(again.status, 409)
  assert.equal(again.body.reason, 'email_taken')
  assert.equal(accountsOf(request.owner_email).length, 1, 'la cuenta no se tocó')
})
await run('Variante 2: guardado, respuesta perdida y GET con 404 genérico («Route not found») → no prueba ausencia; la segunda consulta confirma y completa', async () => {
  S.authCreate = 'lost-after-save'
  S.authGetSeq = ['route-404']
  const r = await call()
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(gets(), 2)
  complete()
})
await run('Variante 2 persistente: ambas consultas con 404 genérico → referencia, sin borrar ni asegurar nada', async () => {
  S.authCreate = 'lost-after-save'
  S.authGet = 'route-404'
  const r = await call()
  supportWithoutPromise(r)
  assert.equal(gets(), 2)
  assert.ok(!S.calls.some(c => c.startsWith('DELETE')), 'nada se borra')
  assert.equal(accountsOf(request.owner_email)[0].app_metadata.signup_attempt_id, r.body.reference)
  assert.equal(shopsOf(request.slug).length, 0)
})
await run('422 de validación de Auth: rechazo definitivo, sin verificaciones y "no se guardó nada"', async () => {
  S.authCreate = '422-validation'
  const r = await call()
  assert.equal(r.status, 500)
  assert.equal(r.body.reason, 'retry')
  assert.match(r.body.error, /No se guardó nada/)
  assert.equal(gets(), 0)
  nothingNew()
})
await run('Correo preexistente: 409 con motivo de correo, la cuenta existente queda intacta y no se crea nada', async () => {
  const r = await call({ ...request, owner_email: 'existing@example.invalid' })
  assert.equal(r.status, 409)
  assert.equal(r.body.reason, 'email_taken')
  assert.ok(!S.calls.some(c => c.startsWith('DELETE')), 'nada se borra')
  assert.ok(!S.calls.some(c => c === 'POST /rest/v1/tenants'), 'no se crea barbería')
  nothingNew()
})
await run('Enlace ocupado: 409 con motivo de enlace, antes de crear la cuenta', async () => {
  const r = await call({ ...request, slug: 'existing-shop' })
  assert.equal(r.status, 409)
  assert.equal(r.body.reason, 'slug_taken')
  nothingNew()
})

// ── Regresión con el SDK real: escrituras de base con respuesta perdida ─────
for (const table of ['tenants', 'profiles', 'services_catalog']) {
  await run(`Respuesta perdida después de guardar en ${table}: limpieza por id y reintento exitoso`, async () => {
    S.loseAfterInsert = table
    const r = await call()
    assert.equal(r.status, 500)
    assert.equal(r.body.reason, 'retry')
    nothingNew()
    S.loseAfterInsert = null
    assert.equal((await call()).status, 200)
    complete()
  })
}
await run('Limpieza incompleta (Auth no responde al borrar): referencia visible y la cuenta queda marcada', async () => {
  S.loseAfterInsert = 'profiles'
  S.authDelete = 'network'
  const r = await call()
  assert.equal(r.status, 500)
  assert.equal(r.body.reason, 'support')
  assert.match(r.body.reference, /^[0-9a-f-]{36}$/)
  assert.equal(accountsOf(request.owner_email)[0].app_metadata.signup_attempt_id, r.body.reference)
  assert.equal(shopsOf(request.slug).length, 0, 'la barbería sí se deshizo')
})
// ── Tope por hora (trigger trg_signup_hourly_cap) ───────────────────────────
// Orden de publicación: el trigger se activa recién con este servidor publicado.
await run('El trigger del tope rechaza la barbería: 429 con motivo y la cuenta creada se deshace', async () => {
  S.tenantInsert = 'cap'
  const r = await call()
  assert.equal(r.status, 429)
  assert.equal(r.body.reason, 'rate_limited')
  nothingNew()
})
await run('El trigger rechaza y Auth no responde al borrar: referencia de soporte, nunca una cuenta huérfana sin rastro', async () => {
  S.tenantInsert = 'cap'
  S.authDelete = 'network'
  const r = await call()
  assert.equal(r.status, 500)
  assert.equal(r.body.reason, 'support')
  assert.match(r.body.reference, /^[0-9a-f-]{36}$/)
  assert.equal(accountsOf(request.owner_email)[0].app_metadata.signup_attempt_id, r.body.reference, 'la cuenta queda marcada con la referencia')
  assert.equal(shopsOf(request.slug).length, 0)
})
await run('Alta normal con el SDK real', async () => {
  const r = await call()
  assert.equal(r.status, 200)
  complete()
})

if (failed.length) { console.log(`create-tenant (SDK real, transporte simulado): ${failed.length} escenarios fallan`); process.exit(1) }
console.log(`create-tenant (SDK real, transporte simulado): ${n} escenarios OK`)
