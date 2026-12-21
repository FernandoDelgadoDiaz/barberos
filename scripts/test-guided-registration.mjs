// Actual registration handler; memory-only data, no network or real users.
import assert from 'node:assert/strict'
import { validateRegistrationSetup } from '../src/utils/registrationSetup.ts'
import { LEGAL_VERSION } from '../src/legal/legal.ts'
process.env.SUPABASE_URL = 'http://memory.local'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'memory-only'
process.env.SIGNUP_RECHECK_DELAY_MS = '0' // segunda verificación de P-3 sin espera en memoria
const { db, resetDb } = await import('./support/supabase-memory.mjs')
const { handler } = await import('../netlify/functions/create-tenant.ts')

const rules = [
  { from_service: 1, to_service: 3, barber_pct: 50, owner_pct: 50 },
  { from_service: 4, to_service: 4, barber_pct: 100, owner_pct: 0 },
  { from_service: 5, to_service: null, barber_pct: 50, owner_pct: 50 }
]
const seed = {
  tables: {
    tenants: [{ id: 'existing', slug: 'existing-shop', name: 'Synthetic existing shop',
      opening_time: '09:00', closing_time: '20:00', commission_rules: { rules, resets_daily: true },
      is_active: true }],
    profiles: [{ id: 'existing-profile', tenant_id: 'existing', user_id: 'existing-user',
      role: 'owner', works_as_barber: false, earning_mode: 'tenant_rules' }],
    services_catalog: [{ id: 'existing-service', tenant_id: 'existing', name: 'Corte', base_price: 10000, category: 'servicio' }],
    service_logs: [{ id: 'existing-log', tenant_id: 'existing', barber_earning: 5000, owner_earning: 5000 }],
    shifts: [{ id: 'existing-shift', tenant_id: 'existing', status: 'open' }],
    product_sales: [{ id: 'existing-product-sale', tenant_id: 'existing', price: 3000 }],
  },
  authUsers: { 'existing-user': { id: 'existing-user', email: 'existing@example.invalid' } },
  users: {}
}
const setup = {
  version: 1, opening_time: '10:00', closing_time: '19:30', owner_mode: 'manager',
  services: [{ name: ' Corte nuevo ', base_price: 12345.50, duration_min: 30 }],
  commission_rules: { rules, resets_daily: true }
}
const request = { barberia_name: 'New synthetic shop', slug: 'new-shop',
  owner_name: 'Synthetic owner', owner_email: 'new@example.invalid', owner_password: 'test-only-password',
  contact_phone: '0000000000', setup, accept_terms: true, terms_version: LEGAL_VERSION }
const call = body => handler({ httpMethod: 'POST', body: JSON.stringify(body) })
const unchanged = () => {
  for (const [table, rows] of Object.entries(seed.tables)) {
    assert.deepEqual(db.tables[table].filter(r => r.id === 'existing' || r.tenant_id === 'existing'), rows, table)
  }
  assert.deepEqual(db.authUsers['existing-user'], seed.authUsers['existing-user'])
}
const noWrites = () => {
  assert.deepEqual(db.tables, seed.tables)
  assert.deepEqual(db.authUsers, seed.authUsers)
}
let count = 0
const run = async (name, fn) => {
  resetDb(seed)
  await fn()
  unchanged()
  count++
  console.log('  ✓',name)
}
const success = async (newSetup) => {
  const response = await call({ ...request, setup: newSetup })
  assert.equal(response.statusCode, 200, response.body)
  const id = JSON.parse(response.body).tenant_id
  const tenant = db.tables.tenants.find(r => r.id === id)
  const profile = db.tables.profiles.find(r => r.tenant_id === id)
  const catalog = db.tables.services_catalog.filter(r => r.tenant_id === id)
  assert.ok(tenant && profile)
  assert.equal(profile.role, 'owner')
  assert.equal(db.authUsers[profile.user_id].email, request.owner_email)
  assert.equal(db.tables.service_logs.length, seed.tables.service_logs.length)
  assert.equal(db.tables.shifts.length, seed.tables.shifts.length)
  assert.equal(db.tables.product_sales.length, seed.tables.product_sales.length)
  return { tenant, profile, catalog }
}
await run('Stepped rules, opening times and actual catalog saved only for new tenant', async () => {
  const {tenant,profile,catalog} = await success(setup)
  assert.deepEqual(tenant.commission_rules, setup.commission_rules)
  assert.equal(tenant.opening_time, '10:00')
  assert.equal(tenant.closing_time, '19:30')
  assert.equal(profile.works_as_barber, false)
  assert.equal(profile.earning_mode, 'tenant_rules')
  assert.equal(catalog.length, 1)
  assert.equal(catalog[0].name, 'Corte nuevo')
  assert.equal(catalog[0].base_price, 12345.5)
  assert.equal(catalog[0].duration_min, 30)
})
await run('Fixed percentage, owner working under general rules', async () => {
  const fixed = { rules: [{ from_service: 1, to_service: null, barber_pct: 70, owner_pct: 30 }], resets_daily: true }
  const { tenant,profile } = await success({ ...setup, owner_mode:'barber_rules', commission_rules: fixed })
  assert.deepEqual(tenant.commission_rules, fixed)
  assert.equal(profile.works_as_barber, true)
  assert.equal(profile.earning_mode,'tenant_rules')
})
await run('Owner working and keeping own service revenue', async () => {
  const {profile} = await success({ ...setup, owner_mode:'barber_owner100' })
  assert.equal(profile.works_as_barber,true)
  assert.equal(profile.earning_mode,'owner_100')
})
await run('Legacy request remains compatible', async () => {
  const {tenant,profile,catalog} = await success(undefined)
  assert.deepEqual(tenant.commission_rules, { rules: [
    { from_service: 1, to_service: 1, barber_pct: 100, owner_pct: 0 },
    { from_service: 2, to_service: null, barber_pct: 50, owner_pct: 50 }
  ], resets_daily: true })
  assert.equal(profile.works_as_barber,undefined) // DB default, as before.
  assert.equal(catalog.length,4)
})
await run('Reject duplicate slug without any write', async () => {
  assert.equal((await call({...request,slug:'existing-shop'})).statusCode,409)
  noWrites()
})
await run('Reject duplicate email without altering existing user', async () => {
  assert.equal((await call({...request,owner_email:'existing@example.invalid'})).statusCode,409, 'correo ya registrado: 409 con guía, no 500')
  noWrites()
})
for (const table of ['tenants','profiles','services_catalog']) {
  await run('Rollback after failed insert: '+table, async () => {
    db.failInsertOn=table
    assert.equal((await call(request)).statusCode,500)
    noWrites()
  })
}
const invalid = {
  'invalid version': {...setup,version:2},
  'invalid opening': {...setup,opening_time:'24:00'},
  'identical times': {...setup,closing_time:setup.opening_time},
  'invalid owner mode': {...setup,owner_mode:'admin'},
  'no services': {...setup,services:[]},
  'zero price': {...setup,services:[{...setup.services[0],base_price:0}]},
  'fractional cents': {...setup,services:[{...setup.services[0],base_price:1.001}]},
  'price under one cent': {...setup,services:[{...setup.services[0],base_price:0.00000001}]},
  'price rounding to zero': {...setup,services:[{...setup.services[0],base_price:0.004}]},
  'price over column maximum': {...setup,services:[{...setup.services[0],base_price:100000000}]},
  'string price': {...setup,services:[{...setup.services[0],base_price:'100'}]},
  'zero duration': {...setup,services:[{...setup.services[0],duration_min:0}]},
  'duplicate service': {...setup,services:[setup.services[0],{...setup.services[0],name:'corte NUEVO'}]},
  'gap in tiers': {...setup,commission_rules:{rules:[rules[0],{...rules[1],from_service:5},rules[2]],resets_daily:true}},
  'overlap in tiers': {...setup,commission_rules:{rules:[rules[0],{...rules[1],from_service:3},rules[2]],resets_daily:true}},
  'invalid split': {...setup,commission_rules:{rules:[{...rules[0],barber_pct:40},...rules.slice(1)],resets_daily:true}},
  'closed final tier': {...setup,commission_rules:{rules:[...rules.slice(0,2),{...rules[2],to_service:10}],resets_daily:true}},
  'invalid reset': {...setup,commission_rules:{rules,resets_daily:false}},
  'null configuration': null
}
for(const [name,newSetup] of Object.entries(invalid)) {
  await run('Reject '+name+' before writes', async () => {
    assert.equal(validateRegistrationSetup(newSetup).ok,false)
    assert.equal((await call({...request,setup:newSetup})).statusCode,400)
    noWrites()
  })
}
await run('Ignore non-allowlisted fields; no cross-tenant injection', async () => {
  const {tenant,profile,catalog} = await success({...setup, tenant_id:'existing', is_active:false,
    services:[{...setup.services[0],tenant_id:'existing',category:'producto'}],
    commission_rules:{...setup.commission_rules,unrecognized:'ignored'}})
  assert.notEqual(tenant.id,'existing')
  assert.equal(profile.tenant_id,tenant.id)
  assert.equal(catalog[0].tenant_id,tenant.id)
  assert.equal(catalog[0].category,undefined)
  assert.equal(tenant.is_active,true)
  assert.deepEqual(tenant.commission_rules,setup.commission_rules)
})
await run('Prices are stored as exact cents (float noise normalized)', async () => {
  const {catalog} = await success({...setup, services:[{...setup.services[0], base_price: 0.1 + 0.2}, {name:'Minimo', base_price:0.01, duration_min:10}]})
  assert.deepEqual(catalog.map(c => c.base_price), [0.3, 0.01])
})
// R-3 / R-4: server-side minimums and anti-abuse, all rejected before any write.
for (const [name, patch] of Object.entries({
  'short password': { owner_password: '1234567' },
  'overlong password': { owner_password: 'x'.repeat(73) },
  'invalid email': { owner_email: 'no-es-un-correo' },
  'honeypot filled': { website: 'http://spam.example' },
})) {
  await run('Reject '+name+' before writes', async () => {
    assert.equal((await call({ ...request, ...patch })).statusCode, 400)
    noWrites()
  })
}
await run('Accept an 8-character password and an empty honeypot', async () => {
  const res = await call({ ...request, owner_password: '12345678', website: '' })
  assert.equal(res.statusCode, 200, res.body)
})
await run('Hourly cap on new shops returns 429 without writing', async () => {
  const now = new Date().toISOString()
  for (let i = 0; i < 10; i++) db.tables.tenants.push({ id: 'recent-'+i, slug: 'recent-'+i, created_at: now })
  const before = structuredClone(db.tables)
  const res = await call(request)
  assert.equal(res.statusCode, 429)
  assert.deepEqual(db.tables, before)
  assert.deepEqual(db.authUsers, seed.authUsers)
  db.tables.tenants = db.tables.tenants.filter(t => !String(t.id).startsWith('recent-'))
})
await run('Older signups do not count toward the hourly cap', async () => {
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
  for (let i = 0; i < 10; i++) db.tables.tenants.push({ id: 'old-'+i, slug: 'old-'+i, created_at: old })
  assert.equal((await call(request)).statusCode, 200)
  db.tables.tenants = db.tables.tenants.filter(t => !String(t.id).startsWith('old-'))
})
// P-3: exceptions (not just returned errors) and failures inside the cleanup itself.
for (const table of ['tenants','profiles','services_catalog']) {
  await run('No orphans after an exception inserting '+table, async () => {
    db.throwInsertOn=table
    const res = await call(request)
    assert.equal(res.statusCode,500)
    noWrites()
  })
}
await run('Cleanup keeps going when one cleanup step fails, and reports it', async () => {
  db.failInsertOn='services_catalog'
  db.failDeleteOn='tenants'
  const res = await call(request)
  assert.equal(res.statusCode,500)
  assert.match(JSON.parse(res.body).error, /soporte/)
  // The tenant row could not be removed, but every other step still ran.
  assert.deepEqual(db.authUsers, seed.authUsers, 'auth user removed')
  assert.equal(db.tables.profiles.length, seed.tables.profiles.length, 'profile removed')
  assert.equal(db.tables.services_catalog.length, seed.tables.services_catalog.length)
  assert.equal(db.tables.tenants.length, seed.tables.tenants.length + 1, 'only the tenant row is left')
})
await run('Cleanup survives an exception in a cleanup step', async () => {
  db.throwInsertOn='services_catalog'
  db.throwDeleteOn='profiles'
  const res = await call(request)
  assert.equal(res.statusCode,500)
  assert.deepEqual(db.authUsers, seed.authUsers, 'auth user removed')
  assert.equal(db.tables.tenants.length, seed.tables.tenants.length, 'tenant removed')
})
await run('Auth user deletion failure is reported, not hidden', async () => {
  db.failInsertOn='profiles'
  db.failAuthDelete=true
  const res = await call(request)
  assert.equal(res.statusCode,500)
  assert.match(JSON.parse(res.body).error, /soporte/)
  assert.equal(db.tables.tenants.length, seed.tables.tenants.length, 'tenant removed')
})
await run('A retry after a failed signup succeeds with the same slug and email', async () => {
  db.throwInsertOn='services_catalog'
  assert.equal((await call(request)).statusCode,500)
  noWrites()
  db.throwInsertOn=null
  await success(setup)
})
// P-3 (2ª auditoría): la escritura se guarda pero la respuesta se pierde (excepción
// DESPUÉS de escribir). El servidor asigna los ids antes de escribir, así que la
// limpieza los conoce aunque la respuesta nunca llegue.
for (const step of ['tenants', 'profiles', 'services_catalog']) {
  await run('Respuesta perdida después de guardar en '+step+': no queda nada y el reintento funciona', async () => {
    db.loseResponseOn = step
    const res = await call(request)
    assert.equal(res.statusCode, 500)
    assert.match(JSON.parse(res.body).error, /No se guardó nada/)
    noWrites()
    db.loseResponseOn = null
    await success(setup)
  })
}
await run('Respuesta perdida después de crear la cuenta: se confirma por id y marca y el alta se completa', async () => {
  db.loseResponseOn = 'auth'
  const res = await call(request)
  assert.equal(res.statusCode, 200, res.body)
  const accounts = Object.values(db.authUsers).filter(u => u.email === request.owner_email)
  assert.equal(accounts.length, 1, 'una sola cuenta')
  const tenant = db.tables.tenants.find(t => t.slug === request.slug)
  assert.ok(tenant, 'barbería creada')
  assert.equal(accounts[0].app_metadata.signup_tenant_id, tenant.id)
  assert.ok(db.tables.profiles.some(p => p.user_id === accounts[0].id && p.tenant_id === tenant.id && p.role === 'owner'))
})
await run('Excepción ANTES de crear la cuenta: no se puede probar la ausencia → referencia sin asegurar nada; el reintento funciona', async () => {
  db.loseResponseOn = 'auth-before'
  const res = await call(request)
  assert.equal(res.statusCode, 500)
  const body = JSON.parse(res.body)
  assert.equal(body.reason, 'support')
  assert.match(body.reference, /^[0-9a-f-]{36}$/)
  assert.doesNotMatch(body.error, /No se guardó nada/)
  noWrites()
  db.loseResponseOn = null
  await success(setup)
})
await run('Cada intento queda identificado por el servidor (ids previos a la escritura)', async () => {
  const { tenant, profile } = await success(setup)
  const meta = db.authUsers[profile.user_id].app_metadata
  assert.match(meta.signup_attempt_id, /^[0-9a-f-]{36}$/)
  assert.equal(meta.signup_tenant_id, tenant.id, 'la cuenta apunta a su barbería por id')
})
await run('Resultado incierto: soporte con código, sin borrar por correo ni por enlace', async () => {
  db.loseResponseOn = 'auth'
  db.failAuthGet = true
  const res = await call(request)
  assert.equal(res.statusCode, 500)
  const body = JSON.parse(res.body)
  assert.match(body.error, /soporte/)
  assert.equal(body.reason, 'support')
  assert.doesNotMatch(body.error, /No se guardó nada/)
  assert.match(body.reference, /^[0-9a-f-]{36}$/, 'código del intento para soporte')
  const left = Object.values(db.authUsers).filter(u => u.email === request.owner_email)
  assert.equal(left.length, 1)
  assert.equal(left[0].app_metadata.signup_attempt_id, body.reference, 'el código identifica exactamente la cuenta incompleta')
  // Reintento con el mismo correo: guía clara (409), y no se borra nada por coincidencia.
  db.loseResponseOn = null
  db.failAuthGet = false
  const retry = await call(request)
  assert.equal(retry.statusCode, 409)
  assert.match(JSON.parse(retry.body).error, /correo.*soporte|soporte.*correo/s)
  assert.equal(Object.values(db.authUsers).filter(u => u.email === request.owner_email).length, 1, 'la cuenta existente no se tocó')
  assert.equal(db.tables.tenants.length, seed.tables.tenants.length)
  delete db.authUsers[left[0].id]
})
await run('Correo ya registrado (cuenta ajena): 409 en castellano y nada borrado', async () => {
  const res = await call({ ...request, owner_email: 'existing@example.invalid' })
  assert.equal(res.statusCode, 409)
  assert.doesNotMatch(JSON.parse(res.body).error, /already|Failed/)
  noWrites()
})
// R-4 (2ª auditoría): conteo e inserción separados. Reproducción de OpenAI: 9 altas
// recientes y dos simultáneas. Sin el control atómico pasan las dos (11).
const seedRecent = n => { const now = new Date().toISOString(); for (let i = 0; i < n; i++) db.tables.tenants.push({ id: 'recent-'+i, slug: 'recent-'+i, created_at: now }) }
const dropRecent = () => { db.tables.tenants = db.tables.tenants.filter(t => !String(t.id).startsWith('recent-')) }
const cleanNew = () => {
  const ids = db.tables.tenants.filter(t => t.id !== 'existing' && !String(t.id).startsWith('recent-')).map(t => t.id)
  for (const t of Object.keys(db.tables)) db.tables[t] = db.tables[t].filter(r => !ids.includes(r.id) && !ids.includes(r.tenant_id))
  for (const id of Object.keys(db.authUsers)) if (id !== 'existing-user') delete db.authUsers[id]
}
await run('R-4 reproducido: el control previo solo no es atómico (9 + 2 simultáneas = 11)', async () => {
  seedRecent(9)
  const rs = await Promise.all([call(request), call({ ...request, slug: 'otra-barberia', owner_email: 'otra@example.invalid' })])
  assert.deepEqual(rs.map(r => r.statusCode), [200, 200])
  assert.equal(db.tables.tenants.filter(t => t.created_at).length, 11)
  cleanNew(); dropRecent()
})
await run('R-4 con el tope atómico de la base: una pasa, la otra 429 y sin cuenta huérfana', async () => {
  seedRecent(9)
  db.tenantInsertCap = 10
  const rs = await Promise.all([call(request), call({ ...request, slug: 'otra-barberia', owner_email: 'otra@example.invalid' })])
  assert.deepEqual(rs.map(r => r.statusCode).sort(), [200, 429])
  assert.equal(db.tables.tenants.filter(t => t.created_at).length, 10)
  assert.equal(Object.keys(db.authUsers).length, 2, 'solo la cuenta existente y la del alta aceptada')
  assert.equal(db.tables.profiles.length, seed.tables.profiles.length + 1)
  cleanNew(); dropRecent()
})
// P-6: verificación del correo del dueño nuevo, apagada por defecto.
await run('Sin OWNER_EMAIL_VERIFICATION el alta queda como hoy: correo confirmado', async () => {
  delete process.env.OWNER_EMAIL_VERIFICATION
  const response = await call(request)
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(JSON.parse(response.body).email_verification, 'not_required')
  const user = Object.values(db.authUsers).find(u => u.email === request.owner_email)
  assert.equal(user.email_confirm, true)
})
await run('Con OWNER_EMAIL_VERIFICATION=required el dueño nuevo queda pendiente de confirmar', async () => {
  process.env.OWNER_EMAIL_VERIFICATION = 'required'
  try {
    const response = await call(request)
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(JSON.parse(response.body).email_verification, 'pending')
    const user = Object.values(db.authUsers).find(u => u.email === request.owner_email)
    assert.equal(user.email_confirm, false)
  } finally {
    delete process.env.OWNER_EMAIL_VERIFICATION
  }
})
// P-7: mientras los textos no están completos y aprobados (LEGAL_READY false),
// el alta no pide ni registra aceptación, como hoy en producción.
await run('Términos sin publicar: el alta no exige aceptación ni guarda constancia', async () => {
  const { accept_terms, terms_version, ...plain } = request
  const response = await call(plain)
  assert.equal(response.statusCode, 200, response.body)
  const user = Object.values(db.authUsers).find(u => u.email === request.owner_email)
  assert.equal(user.app_metadata.terms_version, undefined)
  assert.equal(user.app_metadata.terms_accepted_at, undefined)
})
// Con los textos publicados: aceptación obligatoria, registrada por el servidor.
const requireTerms = async fn => {
  process.env.LEGAL_REQUIRE_ACCEPTANCE = '1'
  try { await fn() } finally { delete process.env.LEGAL_REQUIRE_ACCEPTANCE }
}
for (const [name, patch] of [
  ['sin aceptar', { accept_terms: undefined }],
  ['aceptación falsa', { accept_terms: false }],
  ['aceptación como texto', { accept_terms: 'true' }],
  ['versión vieja o ausente', { terms_version: '2020-01-01' }],
]) {
  await run('Términos publicados: ' + name + ' → 400 sin escribir nada', () => requireTerms(async () => {
    const response = await call({ ...request, ...patch })
    assert.equal(response.statusCode, 400)
    assert.match(JSON.parse(response.body).error, /términos/)
    noWrites()
  }))
}
await run('Términos publicados: la cuenta guarda versión y fecha de aceptación (app_metadata, fijado por el servidor)', () => requireTerms(async () => {
  const before = Date.now()
  const { profile } = await success(setup)
  const meta = db.authUsers[profile.user_id].app_metadata
  assert.equal(meta.terms_version, LEGAL_VERSION)
  const at = Date.parse(meta.terms_accepted_at)
  assert.ok(at >= before - 1000 && at <= Date.now() + 1000)
}))
console.log('Guided registration: '+count+' scenarios passed')
