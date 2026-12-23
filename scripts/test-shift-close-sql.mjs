// Cierre de turno, cierre del día y cierre automático: los handlers REALES de
// netlify/functions contra las migraciones REALES en un Postgres 17 descartable.
// Datos ficticios. Nunca toca producción.
//   PGTEST_URL=postgres://... node --import ./scripts/support/supabase-postgres-loader.mjs scripts/test-shift-close-sql.mjs
//
// Contraste con la versión anterior (tiene que fallar P-11):
//   HANDLERS_DIR=/ruta/866c90a/netlify/functions SKIP_MIGRATIONS=1 ONLY=P-11 PGTEST_URL=... node --import ... (igual)
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

process.env.SUPABASE_URL = 'http://postgres.local'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
const { pool, hooks } = await import('./support/supabase-postgres.mjs')
const DIR = process.env.HANDLERS_DIR ? pathToFileURL(resolve(process.env.HANDLERS_DIR) + '/').href : new URL('../netlify/functions/', import.meta.url).href
const H = Object.fromEntries(await Promise.all(['close-shift', 'close-day', 'pause-shift', 'open-shift', 'log-service'].map(async n => [n, (await import(DIR + n + '.ts')).handler])))
console.error = console.warn = () => {} // los handlers registran los rechazos esperados

const read = f => readFileSync(new URL(f, import.meta.url), 'utf8')
const BASE = read('./support/void-attention-schema.sql') + read('./support/shift-close-schema.sql')
const VOID = read('../supabase/migrations/20261206000000_owner_void_attention.sql') + '\n' + read('../supabase/migrations/20261222090000_void_attention_cents.sql')
const CORE = read('../supabase/migrations/20261224090000_shift_close_core.sql')
const AUTO = read('../supabase/migrations/20261224100000_auto_close_shifts.sql')
const REVERT = { core: read('./release/revert-shift-close-core.sql'), auto: read('./release/revert-auto-close.sql') }

const q = async (sql, params) => (await pool.query(sql, params)).rows
const one = async (sql, params) => (await q(sql, params))[0]
const TZ = 'America/Argentina/Rio_Gallegos'
const at = s => new Date(s + '-03:00').toISOString() // hora de Río Gallegos
const RULES = { resets_daily: true, rules: [
  { from_service: 1, to_service: 3, barber_pct: 50, owner_pct: 50 },
  { from_service: 4, to_service: 4, barber_pct: 100, owner_pct: 0 },
  { from_service: 5, to_service: null, barber_pct: 50, owner_pct: 50 },
] }

async function reset(migrate = true) {
  hooks.users = {}; hooks.before = null
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; DROP SCHEMA IF EXISTS auth CASCADE;' + BASE)
  await pool.query(VOID)
  if (migrate && !process.env.SKIP_MIGRATIONS) { await pool.query(CORE); await pool.query(AUTO) }
}

let nShop = 0
/** Una barbería ficticia con dueño, un barbero y su catálogo. auto: activa el cierre automático. */
async function shop({ auto = false, open = '14:00', close = '22:00', time = '02:00', idle = 90, tz = TZ } = {}) {
  const k = ++nShop
  const t = await one(`insert into tenants (name, commission_rules, opening_time, closing_time) values ($1, $2, $3, $4) returning id`, ['Local ' + k, RULES, open, close])
  if (auto) await q(`update tenants set auto_close_enabled = true, auto_close_time = $2, auto_close_idle_minutes = $3, timezone = $4 where id = $1`, [t.id, time, idle, tz])
  const person = async (role, name) => {
    const token = `tok-${k}-${name}`, uid = crypto.randomUUID()
    hooks.users[token] = uid
    const p = await one(`insert into profiles (tenant_id, user_id, role, display_name) values ($1, $2, $3, $4) returning id`, [t.id, uid, role, name])
    return { id: p.id, uid, token, tenant: t.id }
  }
  const s = { tenant: t.id, owner: await person('owner', 'Dueño'), barber: await person('barber', 'Barbero'), addBarber: n => person('barber', n) }
  s.service = (await one(`insert into services_catalog (tenant_id, name, base_price) values ($1, 'Corte', 20000) returning id`, [t.id])).id
  s.product = (await one(`insert into services_catalog (tenant_id, name, base_price, category) values ($1, 'Cera', 15000, 'producto') returning id`, [t.id])).id
  return s
}
const shiftAt = async (b, startedAt, status = 'open') => (await one(`insert into shifts (tenant_id, barber_id, started_at, created_at, status) values ($1, $2, $3, $3, $4) returning id`, [b.tenant, b.id, startedAt, status])).id
const shiftOf = id => one(`select * from shifts where id = $1`, [id])
const money = s => [s.total_services, s.total_revenue, s.barber_earnings, s.owner_earnings]

/** Atención ya guardada, con el reparto por tramos del turno. */
async function attend(b, shift, when, price, { tip = 0, product = 0 } = {}) {
  const { n } = await one(`select count(*)::int n from appointments where shift_id = $1`, [shift])
  const { t } = await one(`select count(*)::int t from appointments where shift_id = $1 and total_price > 0`, [shift])
  const pct = t + 1 === 4 ? 100 : 50
  const cb = Math.round(price * pct) / 100, co = Math.round((price - cb) * 100) / 100
  const a = await one(`insert into appointments (tenant_id, barber_id, shift_id, attention_number, total_price, total_barber_earning, total_owner_earning, started_at, created_at)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$8) returning id`, [b.tenant, b.id, shift, n + 1, price, cb + tip, co + product, when])
  await q(`insert into service_logs (tenant_id, barber_id, price_charged, barber_earning, owner_earning, service_number_today, started_at, created_at, shift_id, appointment_id, tip_amount, others_amount)
    values ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10,$11)`, [b.tenant, b.id, price, cb + tip, co + product, price ? t + 1 : 0, when, shift, a.id, tip, product])
  if (product) await q(`insert into product_sales (tenant_id, appointment_id, barber_id, product_name, unit_price, quantity, line_total, sold_at) values ($1,$2,$3,'Cera',$4,1,$4,$5)`, [b.tenant, a.id, b.id, product, when])
  return a.id
}
async function call(name, b, body = {}) {
  const res = await H[name]({ httpMethod: 'POST', headers: { authorization: 'Bearer ' + b.token }, body: JSON.stringify({ tenant_id: b.tenant, barber_id: b.id, ...body }) })
  return { status: res.statusCode, body: JSON.parse(res.body || '{}') }
}
const closeShift = (b, id) => call('close-shift', b, { shift_id: id })
const closeDay = (b, date) => call('close-day', b, { date })
const sell = (b, s, id, extra = {}) => call('log-service', b, { services: [{ service_id: s.service, price_charged: 20000 }], started_at: new Date().toISOString(), shift_id: id, payment_method: 'efectivo', ...extra })
const run = async now => (await one(`select auto_close_run($1) r`, [now])).r
const evaluate = (id, now) => one(`select * from auto_close_evaluate($1, $2)`, [id, now])
const summary = (b, date) => one(`select total_services, total_revenue, barber_earnings, owner_earnings from daily_summaries where barber_id = $1 and summary_date = $2`, [b.id, date])
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })
const DAY = 86400000

let ok = 0, failed = 0
async function t(name, fn, { migrate = true } = {}) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  await reset(migrate)
  try { await fn(); ok++; console.log('  ✓', name) } catch (e) {
    failed++; console.log('  ✗', name, '\n     ', String(e.message).split('\n').slice(0, 12).join('\n      '))
  }
}

// El caso real reproducido con datos ficticios: cuatro atenciones, la cuarta al 100%.
async function case83(b, shift, day = '2026-12-21') {
  for (const [h, p] of [['16:40', 21000], ['17:30', 21000], ['18:20', 21000], ['19:10', 20000]]) await attend(b, shift, at(`${day}T${h}`), p)
}
const EXPECTED83 = [4, 83000, 51500, 31500]

await t('1 · Cierre manual normal: suma las líneas y queda marcado como manual', async () => {
  const s = await shop(), id = await shiftAt(s.barber, at('2026-12-21T16:37'))
  await case83(s.barber, id)
  const r = await closeShift(s.barber, id)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.deepEqual(money(r.body.shift), EXPECTED83)
  const sh = await shiftOf(id)
  assert.deepEqual([sh.status, sh.close_source], ['closed', 'manual'])
  assert.ok(Math.abs(Date.parse(sh.closed_at) - Date.now()) < 5000, 'fecha y hora efectiva')
})

await t('2 · Cierre automático normal a las 02:00, con registro auditable', async () => {
  const s = await shop({ auto: true }), id = await shiftAt(s.barber, at('2026-12-21T16:37'))
  await case83(s.barber, id)
  assert.deepEqual(await run(at('2026-12-22T01:59')), { closed: 0, waiting: 1, blocked: 0, failed: 0 })
  assert.deepEqual(await run(at('2026-12-22T02:00')), { closed: 1, waiting: 0, blocked: 0, failed: 0 })
  const sh = await shiftOf(id)
  assert.deepEqual([sh.status, sh.close_source, sh.closed_at, sh.started_at], ['closed', 'auto', at('2026-12-22T02:00'), at('2026-12-21T16:37')])
  assert.deepEqual(money(sh), EXPECTED83)
  const ev = await q(`select * from shift_close_events`)
  assert.equal(ev.length, 1)
  assert.deepEqual([ev[0].kind, ev[0].reason, ev[0].shift_id, ev[0].due_at, ev[0].last_activity_at], ['auto_closed', 'forgotten_shift', id, at('2026-12-22T02:00'), at('2026-12-21T19:10')])
  assert.deepEqual(money(ev[0]), EXPECTED83)
  // Conserva la fecha operativa de las ventas y no crea cierres diarios.
  assert.equal((await one(`select count(*)::int n from service_logs where (started_at at time zone $1)::date = '2026-12-21' and status = 'completed'`, [TZ])).n, 4)
  assert.equal((await one(`select count(*)::int n from daily_summaries`)).n, 0)
})

await t('3 y 5 · P-11: cerrar el día y después el turno da $83.000 / $51.500 / $31.500, no cero', async () => {
  const s = await shop(), id = await shiftAt(s.barber, at('2026-12-21T16:37'))
  await case83(s.barber, id)
  assert.equal((await closeDay(s.barber, '2026-12-21')).status, 200)
  const r = await closeShift(s.barber, id)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.deepEqual(money(await shiftOf(id)), EXPECTED83)
  assert.deepEqual(Object.values(await summary(s.barber, '2026-12-21')), EXPECTED83)
})

await t('4 · Cerrar el turno y después el día: los mismos importes en los dos', async () => {
  const s = await shop(), id = await shiftAt(s.barber, at('2026-12-21T16:37'))
  await case83(s.barber, id)
  assert.equal((await closeShift(s.barber, id)).status, 200)
  assert.equal((await closeDay(s.barber, '2026-12-21')).status, 200)
  assert.deepEqual(money(await shiftOf(id)), EXPECTED83)
  assert.deepEqual(Object.values(await summary(s.barber, '2026-12-21')), EXPECTED83)
})

await t('P-11 · Repetir el cierre del día no reemplaza el resumen por ceros', async () => {
  const s = await shop(), id = await shiftAt(s.barber, at('2026-12-21T16:37'))
  await case83(s.barber, id)
  for (let i = 0; i < 3; i++) assert.equal((await closeDay(s.barber, '2026-12-21')).status, 200)
  assert.deepEqual(Object.values(await summary(s.barber, '2026-12-21')), EXPECTED83)
})

await t('P-11 · Venta después de cerrar el día: turno y resumen repetido incluyen todo (estados mezclados)', async () => {
  const s = await shop(), id = await shiftAt(s.barber, at('2026-12-21T16:37'))
  await case83(s.barber, id)
  await closeDay(s.barber, '2026-12-21')
  await attend(s.barber, id, at('2026-12-21T21:30'), 10000)
  await closeDay(s.barber, '2026-12-21')
  await closeShift(s.barber, id)
  assert.deepEqual(money(await shiftOf(id)), [5, 93000, 56500, 36500])
  assert.deepEqual(Object.values(await summary(s.barber, '2026-12-21')), [5, 93000, 56500, 36500])
})

await t('Repetir el cierre del turno devuelve el mismo turno sin volver a escribirlo', async () => {
  const s = await shop(), id = await shiftAt(s.barber, at('2026-12-21T16:37'))
  await case83(s.barber, id)
  await closeShift(s.barber, id)
  const before = await one(`select xmin::text, s.* from shifts s where id = $1`, [id])
  const r = await closeShift(s.barber, id)
  assert.equal(r.status, 200)
  assert.deepEqual(money(r.body.shift), EXPECTED83)
  assert.deepEqual(await one(`select xmin::text, s.* from shifts s where id = $1`, [id]), before, 'la fila no se tocó')
})

await t('6 · Turno sin ventas: cierra en cero, manual y automático', async () => {
  const s = await shop({ auto: true }), b2 = await s.addBarber('Dos')
  const a = await shiftAt(s.barber, at('2026-12-21T16:00')), b = await shiftAt(b2, at('2026-12-21T16:00'))
  assert.equal((await closeShift(s.barber, a)).status, 200)
  assert.equal((await run(at('2026-12-22T02:00'))).closed, 1)
  for (const id of [a, b]) assert.deepEqual([(await shiftOf(id)).status, ...money(await shiftOf(id))], ['closed', 0, 0, 0, 0])
})

await t('7 · Turno solo con productos: suma la plata del dueño y no cuenta servicios', async () => {
  const s = await shop({ auto: true }), id = await shiftAt(s.barber, at('2026-12-21T16:00'))
  await attend(s.barber, id, at('2026-12-21T17:00'), 0, { product: 15000 })
  await closeDay(s.barber, '2026-12-21')
  assert.equal((await run(at('2026-12-22T02:00'))).closed, 1)
  assert.deepEqual(money(await shiftOf(id)), [0, 0, 0, 15000])
})

await t('8 · Propinas, adicionales y centavos: exacto al centavo', async () => {
  const s = await shop({ auto: true }), id = await shiftAt(s.barber, at('2026-12-21T16:00'))
  await attend(s.barber, id, at('2026-12-21T17:00'), 0.03, { tip: 0.05, product: 0.1 })
  await attend(s.barber, id, at('2026-12-21T17:30'), 19999.99, { tip: 3000, product: 15000 })
  for (let i = 0; i < 10; i++) await attend(s.barber, id, at(`2026-12-21T18:${10 + i}`), 0.1)
  const lines = await one(`select count(*) filter (where price_charged > 0)::int n, sum(price_charged) p, sum(barber_earning) b, sum(owner_earning) o, sum(price_charged + tip_amount + others_amount) cash from service_logs`)
  assert.equal((await run(at('2026-12-22T02:00'))).closed, 1)
  const sh = await shiftOf(id)
  assert.deepEqual(money(sh), [lines.n, lines.p, lines.b, lines.o])
  assert.equal(sh.total_revenue, 20001.02)
  assert.equal(Math.round((sh.barber_earnings + sh.owner_earnings) * 100), Math.round(lines.cash * 100))
})

await t('9 · Anulaciones: antes y después de cerrar, turno y resumen quedan coherentes', async () => {
  const s = await shop({ auto: true }), id = await shiftAt(s.barber, at('2026-12-21T16:00'))
  await case83(s.barber, id)
  const extra = await attend(s.barber, id, at('2026-12-21T20:00'), 30000)
  await closeDay(s.barber, '2026-12-21')
  await q(`select void_attention($1, $2, 'repetida')`, [extra, s.owner.id])
  assert.equal((await run(at('2026-12-22T02:00'))).closed, 1)
  assert.deepEqual(money(await shiftOf(id)), EXPECTED83, 'no revive la anulada')
  const first = await one(`select id from appointments where shift_id = $1 order by attention_number limit 1`, [id])
  await q(`select void_attention($1, $2, null)`, [first.id, s.owner.id])
  const expected = [3, 62000, 31000, 31000] // la que era 4ª pasa a 3ª: 50/50
  assert.deepEqual(money(await shiftOf(id)), expected)
  assert.deepEqual(Object.values(await summary(s.barber, '2026-12-21')), expected)
  await closeDay(s.barber, '2026-12-21')
  await closeShift(s.barber, id)
  assert.deepEqual(money(await shiftOf(id)), expected)
  assert.deepEqual(Object.values(await summary(s.barber, '2026-12-21')), expected)
})

await t('10 · Turno pausado: se puede cerrar a mano y también se cierra solo; pausar o reanudar cuenta como actividad', async () => {
  const s = await shop({ auto: true }), b2 = await s.addBarber('Dos')
  const a = await shiftAt(s.barber, at('2026-12-21T16:00'), 'paused'), b = await shiftAt(b2, at('2026-12-21T16:00'))
  assert.equal((await closeShift(s.barber, a)).status, 200)
  await q(`update shifts set status = 'paused', paused_at = $2 where id = $1`, [b, at('2026-12-22T01:00')])
  assert.equal((await evaluate(b, at('2026-12-22T02:00'))).reason, 'recent_activity')
  assert.equal((await run(at('2026-12-22T02:30'))).closed, 1)
  assert.equal((await shiftOf(b)).close_source, 'auto')
  // Reanudar borra paused_at; la actividad igual queda registrada.
  const c = await shiftAt(s.barber, at('2026-12-22T15:00'), 'paused')
  assert.equal((await call('pause-shift', s.barber, { shift_id: c })).body.shift.status, 'open')
  assert.ok(Date.now() - Date.parse((await shiftOf(c)).last_activity_at) < 5000)
})

await t('10b · Una pausa que llega tarde no reabre un turno cerrado', async () => {
  const s = await shop(), id = await shiftAt(s.barber, new Date().toISOString())
  hooks.before = async op => { if (op.table === 'shifts' && op.op === 'update') { hooks.before = null; await closeShift(s.barber, id) } }
  assert.equal((await call('pause-shift', s.barber, { shift_id: id })).status, 409)
  assert.equal((await shiftOf(id)).status, 'closed')
})

await t('11 · Actividad pasada la medianoche: última a las 00:45 → primer cierre posible 02:15', async () => {
  const s = await shop({ auto: true }), id = await shiftAt(s.barber, at('2026-12-21T16:00'))
  await attend(s.barber, id, at('2026-12-21T23:25'), 20000)
  await attend(s.barber, id, at('2026-12-22T00:45'), 20000)
  const e = await evaluate(id, at('2026-12-22T02:00'))
  assert.deepEqual([e.decision, e.reason, e.earliest_close_at], ['wait', 'recent_activity', at('2026-12-22T02:15')])
  assert.equal((await run(at('2026-12-22T02:00'))).closed, 0)
  assert.equal((await run(new Date(Date.parse(at('2026-12-22T02:15')) - 1000).toISOString())).closed, 0)
  assert.equal((await run(at('2026-12-22T02:15'))).closed, 1)
  assert.deepEqual(money(await shiftOf(id)), [2, 40000, 20000, 20000])
})

const openedYesterday = b => shiftAt(b, new Date(Date.now() - 2 * DAY).toISOString())

await t('12 · Cobro simultáneo: con la venta a medio guardar no cierra nadie; después cierra con todo', async () => {
  const s = await shop({ auto: true, idle: 30 }), id = await openedYesterday(s.barber)
  let seen
  hooks.before = async op => {
    if (op.table !== 'product_sales') return
    hooks.before = null // líneas guardadas, detalle de productos todavía no
    seen = { auto: await run(new Date().toISOString()), why: (await evaluate(id, new Date().toISOString())).reason, manual: await closeShift(s.barber, id), day: await closeDay(s.barber, today()) }
  }
  const sale = await sell(s.barber, s, id, { products: [{ product_id: s.product, quantity: 1 }], tip_amount: 1000 })
  assert.equal(sale.status, 200, JSON.stringify(sale.body))
  assert.equal(seen.auto.closed, 0)
  assert.equal(seen.why, 'charge_in_progress')
  assert.deepEqual([seen.manual.status, seen.manual.body.code], [409, 'CHARGE_IN_PROGRESS'])
  assert.equal(seen.day.status, 409)
  assert.equal((await closeShift(s.barber, id)).status, 200)
  assert.deepEqual(money(await shiftOf(id)), [1, 20000, 11000, 25000])
})

await t('12b · Cobro simultáneo: con una venta tomando el turno, el automático lo saltea y el manual espera', async () => {
  const s = await shop({ auto: true }), id = await openedYesterday(s.barber)
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const a = await c.query(`insert into appointments (tenant_id, barber_id, shift_id, attention_number, total_price, total_barber_earning, total_owner_earning) values ($1,$2,$3,1,20000,10000,10000) returning id`, [s.tenant, s.barber.id, id])
    assert.deepEqual(await run(new Date().toISOString()), { closed: 0, waiting: 1, blocked: 0, failed: 0 })
    let done = false
    const manual = closeShift(s.barber, id).then(r => { done = true; return r })
    await new Promise(r => setTimeout(r, 250))
    assert.equal(done, false, 'espera a la venta')
    await c.query(`insert into service_logs (tenant_id, barber_id, price_charged, barber_earning, owner_earning, service_number_today, started_at, shift_id, appointment_id) values ($1,$2,20000,10000,10000,1,now(),$3,$4)`, [s.tenant, s.barber.id, id, a.rows[0].id])
    await c.query('COMMIT')
    assert.equal((await manual).status, 200)
    assert.deepEqual(money(await shiftOf(id)), [1, 20000, 10000, 10000])
  } finally { c.release() }
})

await t('12c · El turno se cierra justo antes de guardar la venta: se rechaza y no queda nada', async () => {
  for (const table of ['appointments', 'service_logs']) {
    const s = await shop({ auto: true }), id = await openedYesterday(s.barber)
    hooks.before = async op => {
      if (op.table !== table || op.op !== 'insert') return
      hooks.before = null
      // Para service_logs el cierre normal se niega (cobro en curso): se fuerza para probar la última barrera.
      await q(`update shifts set status = 'closed', closed_at = now() where id = $1`, [id])
    }
    const r = await sell(s.barber, s, id)
    assert.deepEqual([r.status, r.body.code], [409, 'SHIFT_NOT_OPEN'], table)
    assert.equal((await one(`select (select count(*) from appointments where shift_id = $1) + (select count(*) from service_logs where shift_id = $1) n`, [id])).n, 0)
  }
})

await t('13 · Cierre manual y automático a la vez (40 rondas): uno solo cierra, importes exactos', async () => {
  const s = await shop({ auto: true })
  for (let i = 0; i < 40; i++) {
    const b = await s.addBarber('B' + i), id = await shiftAt(b, at('2026-12-21T16:00'))
    await attend(b, id, at('2026-12-21T17:00'), 20000)
    const [m] = await Promise.all([closeShift(b, id), run(new Date(Date.now()).toISOString()), run(new Date().toISOString())])
    assert.equal(m.status, 200)
    const sh = await shiftOf(id)
    assert.deepEqual(money(sh), [1, 20000, 10000, 10000])
    const { n } = await one(`select count(*)::int n from shift_close_events where shift_id = $1 and kind = 'auto_closed'`, [id])
    assert.equal(n, sh.close_source === 'auto' ? 1 : 0)
  }
})

await t('14 · Programador duplicado: simultáneo o repetido, un cierre y un registro', async () => {
  const s = await shop({ auto: true }), id = await shiftAt(s.barber, at('2026-12-21T16:00'))
  await case83(s.barber, id)
  const now = at('2026-12-22T02:00')
  await Promise.all(Array.from({ length: 8 }, () => run(now)))
  await run(now); await run(at('2026-12-22T02:15'))
  const sh = await shiftOf(id)
  assert.deepEqual([...money(sh), sh.closed_at], [...EXPECTED83, now])
  assert.equal((await one(`select count(*)::int n from shift_close_events`)).n, 1)
  // Con otra ejecución en marcha, la segunda se retira sin hacer nada.
  const c = await pool.connect()
  await c.query('BEGIN'); await c.query('select auto_close_run()')
  assert.deepEqual(await run(now), { skipped: 'already_running' })
  await c.query('ROLLBACK'); c.release()
})

await t('15 · Un fallo en un turno no frena a los demás y se reintenta sin duplicar', async () => {
  const s = await shop({ auto: true }), b2 = await s.addBarber('Dos')
  const bad = await shiftAt(s.barber, at('2026-12-21T16:00')), good = await shiftAt(b2, at('2026-12-21T16:00'))
  await case83(s.barber, bad)
  await q(`create function boom() returns trigger language plpgsql as $$ begin raise exception 'falla simulada'; end $$`)
  await q(`create trigger boom before update on shifts for each row when (old.id = '${bad}') execute function boom()`)
  assert.deepEqual(await run(at('2026-12-22T02:00')), { closed: 1, waiting: 0, blocked: 0, failed: 1 })
  assert.deepEqual([(await shiftOf(bad)).status, (await shiftOf(good)).status], ['open', 'closed'])
  assert.deepEqual((await q(`select kind, reason from shift_close_events where shift_id = $1`, [bad])), [{ kind: 'attention_needed', reason: 'internal_error' }])
  await q(`drop trigger boom on shifts`)
  assert.equal((await run(at('2026-12-22T02:15'))).closed, 1)
  assert.deepEqual(money(await shiftOf(bad)), EXPECTED83)
})

await t('16 · Dos barberías con horarios distintos: cada una a su hora', async () => {
  const a = await shop({ auto: true }), b = await shop({ auto: true, open: '20:00', close: '04:00', time: '06:00', idle: 60 })
  const sa = await shiftAt(a.barber, at('2026-12-21T16:00')), sb = await shiftAt(b.barber, at('2026-12-21T20:30'))
  await attend(b.barber, sb, at('2026-12-22T03:30'), 20000)
  assert.equal((await run(at('2026-12-22T02:00'))).closed, 1)
  assert.deepEqual([(await shiftOf(sa)).status, (await shiftOf(sb)).status], ['closed', 'open'])
  assert.equal((await run(at('2026-12-22T06:00'))).closed, 1)
  assert.deepEqual(money(await shiftOf(sb)), [1, 20000, 10000, 10000])
})

await t('17 · Aislamiento: ni cierres ni registro ni funciones cruzan de barbería', async () => {
  const a = await shop({ auto: true }), b = await shop()
  const sa = await shiftAt(a.barber, at('2026-12-21T16:00')), sb = await shiftAt(b.barber, at('2026-12-21T16:00'))
  assert.equal((await closeShift(b.barber, sa)).status, 404)
  assert.equal((await call('close-shift', b.barber, { shift_id: sa, tenant_id: a.tenant })).status, 403)
  assert.equal((await call('close-shift', b.barber, { shift_id: sa, tenant_id: a.tenant, barber_id: a.barber.id })).status, 403)
  assert.equal((await call('close-day', b.barber, { barber_id: a.barber.id, date: '2026-12-21' })).status, 404)
  await run(at('2026-12-22T02:00'))
  assert.deepEqual([(await shiftOf(sa)).status, (await shiftOf(sb)).status], ['closed', 'open'], 'la que no lo activó no se toca')
  const as = async (role, uid, sql) => {
    const c = await pool.connect()
    try { await c.query('BEGIN'); await c.query(`set local role ${role}`); await c.query(`select set_config('test.uid', $1, true)`, [uid ?? '']); return (await c.query(sql)).rows } finally { await c.query('ROLLBACK'); c.release() }
  }
  const events = `select count(*)::int n from shift_close_events`
  assert.equal((await as('authenticated', a.owner.uid, events))[0].n, 1)
  assert.equal((await as('authenticated', a.barber.uid, events))[0].n, 0, 'el barbero no ve el registro')
  assert.equal((await as('authenticated', b.owner.uid, events))[0].n, 0, 'otro dueño tampoco')
  await assert.rejects(as('anon', null, events), /permission denied/)
  for (const sql of [`insert into shift_close_events (tenant_id) values (null)`, `delete from shift_close_events`, `update shift_close_events set reason = 'x'`]) await assert.rejects(as('authenticated', a.owner.uid, sql), /permission denied/)
  const fns = [`auto_close_run()`, `auto_close_preview()`, `auto_close_evaluate('${sa}')`, `shift_settlement('${sa}')`]
  const server = [`close_shift('${sb}','${b.tenant}','${b.barber.id}')`, `close_day('${b.tenant}','${b.barber.id}','2026-12-21')`]
  for (const role of ['anon', 'authenticated']) for (const f of [...fns, ...server]) await assert.rejects(as(role, a.owner.uid, `select ${f}`), /permission denied/, `${role} ${f}`)
  for (const f of fns) await assert.rejects(as('service_role', null, `select ${f}`), /permission denied/, f)
  for (const f of server) await as('service_role', null, `select ${f}`)
  // Configuración: el dueño cambia la suya; no la ajena; el barbero, ninguna.
  const upd = id => `update tenants set auto_close_enabled = true where id = '${id}' returning id`
  assert.equal((await as('authenticated', b.owner.uid, upd(b.tenant))).length, 1)
  assert.equal((await as('authenticated', b.owner.uid, upd(a.tenant))).length, 0)
  assert.equal((await as('authenticated', b.barber.uid, upd(b.tenant))).length, 0)
})

await t('18 · Zona horaria: cambiarla recalcula la hora, también con horario de verano; una inválida avisa y no cierra', async () => {
  const s = await shop({ auto: true }), id = await shiftAt(s.barber, at('2026-12-21T16:00'))
  await q(`update tenants set timezone = 'America/New_York'`)
  assert.equal((await evaluate(id, at('2026-12-22T03:00'))).due_at, '2026-12-22T07:00:00.000Z')
  await q(`update tenants set timezone = 'America/Santiago'`)
  assert.equal((await evaluate(id, at('2026-12-22T03:00'))).due_at, '2026-12-22T05:00:00.000Z', 'verano: UTC-3')
  const winter = await shiftAt(s.barber, '2026-07-10T18:00:00Z')
  assert.equal((await evaluate(winter, '2026-07-12T00:00:00Z')).due_at, '2026-07-11T06:00:00.000Z', 'invierno: UTC-4')
  // El 8/3/2026 a las 02:00 no existe en Nueva York: se toma el instante siguiente válido.
  await q(`update tenants set timezone = 'America/New_York'`)
  const dst = await shiftAt(s.barber, '2026-03-07T20:00:00Z')
  assert.equal((await evaluate(dst, '2026-03-09T00:00:00Z')).due_at, '2026-03-08T07:00:00.000Z')
  await q(`update tenants set timezone = 'Marte/Olimpo'`)
  assert.equal((await run(at('2026-12-23T10:00'))).blocked, 3)
  assert.equal((await shiftOf(id)).status, 'open')
})

await t('19 · App abierta en segundo plano: la venta sobre un turno ya cerrado se rechaza con un código claro', async () => {
  const s = await shop({ auto: true }), id = await shiftAt(s.barber, at('2026-12-19T16:00'))
  await attend(s.barber, id, at('2026-12-19T17:00'), 20000)
  await run(new Date().toISOString())
  const r = await sell(s.barber, s, id)
  assert.deepEqual([r.status, r.body.code], [409, 'SHIFT_NOT_OPEN'])
  assert.deepEqual(money(await shiftOf(id)), [1, 20000, 10000, 10000])
  assert.equal((await one(`select count(*)::int n from appointments`)).n, 1)
  const opened = await call('open-shift', s.barber)
  assert.equal(opened.status, 200)
  assert.equal((await sell(s.barber, s, opened.body.shift.id)).status, 200)
})

await t('20 · Un turno nuevo nunca se cierra: ni en un reintento ni si se abre pasada la hora', async () => {
  const s = await shop({ auto: true }), old = await shiftAt(s.barber, at('2026-12-21T16:00'))
  const late = await s.addBarber('Tarde'), after = await shiftAt(late, at('2026-12-22T02:05'))
  await attend(s.barber, old, at('2026-12-22T01:30'), 20000) // pospone hasta las 03:00
  assert.equal((await run(at('2026-12-22T02:00'))).closed, 0)
  await closeShift(s.barber, old)
  const fresh = await shiftAt(s.barber, at('2026-12-22T02:40'))
  for (const h of ['03:00', '10:00', '16:00', '23:59']) assert.equal((await run(at(`2026-12-22T${h}`))).closed, 0, h)
  assert.deepEqual([(await shiftOf(fresh)).status, (await shiftOf(after)).status, (await shiftOf(old)).close_source], ['open', 'open', 'manual'])
  // Abierto a la 01:30, vence a las 02:00 pero respeta los 90 minutos: 03:00.
  const early = await shiftAt(await s.addBarber('Temprano'), at('2026-12-22T01:30'))
  assert.equal((await evaluate(early, at('2026-12-22T02:00'))).earliest_close_at, at('2026-12-22T03:00'))
})

await t('20b · Varios turnos en un día: cada uno con lo suyo', async () => {
  const s = await shop({ auto: true })
  const a = await shiftAt(s.barber, at('2026-12-21T14:00')); await attend(s.barber, a, at('2026-12-21T15:00'), 20000); await closeShift(s.barber, a)
  const b = await shiftAt(s.barber, at('2026-12-21T18:00')); await attend(s.barber, b, at('2026-12-21T19:00'), 7000)
  await closeDay(s.barber, '2026-12-21')
  await run(at('2026-12-22T02:00'))
  assert.deepEqual([money(await shiftOf(a)), money(await shiftOf(b))], [[1, 20000, 10000, 10000], [1, 7000, 3500, 3500]])
  assert.deepEqual(Object.values(await summary(s.barber, '2026-12-21')), [2, 27000, 13500, 13500])
})

await t('21 · Reglas especiales: cierra con lo guardado aunque las reglas hayan cambiado', async () => {
  const s = await shop({ auto: true }), id = await shiftAt(s.barber, at('2026-12-21T16:00'))
  await case83(s.barber, id) // 50/50, 50/50, 50/50 y 100/0
  await q(`update tenants set commission_rules = '{"rules":[{"from_service":1,"to_service":null,"barber_pct":10,"owner_pct":90}]}'`)
  await run(at('2026-12-22T02:00'))
  assert.deepEqual(money(await shiftOf(id)), EXPECTED83)
  const full = await shiftAt(s.owner, at('2026-12-21T16:00')) // dueño que se queda con el 100%
  const a = await one(`insert into appointments (tenant_id, barber_id, shift_id, attention_number, total_price, total_barber_earning, total_owner_earning, started_at, created_at) values ($1,$2,$3,1,20000,20000,0,$4,$4) returning id`, [s.tenant, s.owner.id, full, at('2026-12-21T17:00')])
  await q(`insert into service_logs (tenant_id, barber_id, price_charged, barber_earning, owner_earning, service_number_today, started_at, created_at, shift_id, appointment_id) values ($1,$2,20000,20000,0,1,$3,$3,$4,$5)`, [s.tenant, s.owner.id, at('2026-12-21T17:00'), full, a.id])
  await run(at('2026-12-22T02:00'))
  assert.deepEqual(money(await shiftOf(full)), [1, 20000, 20000, 0])
})

await t('22 · Liquidaciones históricas: aplicar, ejecutar y repetir cierres no las cambia', async () => {
  // Base anterior, con un turno histórico cuyos totales NO coinciden a propósito con
  // sus líneas: nada debe "corregirlo".
  const s = await shop(), id = await shiftAt(s.barber, at('2026-06-01T16:00'))
  await attend(s.barber, id, at('2026-06-01T17:00'), 20000)
  await q(`update shifts set status = 'closed', closed_at = $2, total_services = 9, total_revenue = 999, barber_earnings = 500, owner_earnings = 499 where id = $1`, [id, at('2026-06-01T22:00')])
  const cols = `id, started_at, closed_at, status, total_services, total_revenue, barber_earnings, owner_earnings`
  const before = await q(`select ${cols} from shifts`), lines = await q(`select * from service_logs`)
  await pool.query(CORE); await pool.query(AUTO)
  await q(`update tenants set auto_close_enabled = true`)
  await run(at('2026-12-22T02:00'))
  assert.equal((await closeShift(s.barber, id)).status, 200)
  assert.deepEqual(await q(`select ${cols} from shifts`), before)
  assert.deepEqual(await q(`select * from service_logs`), lines)
  assert.equal((await shiftOf(id)).close_source, null)
}, { migrate: false })

// Foto del esquema: columnas, funciones con permisos, triggers, índices, restricciones y políticas.
const SNAPSHOT = `select 'col' k, table_name || '.' || column_name || ' ' || data_type || ' ' || coalesce(column_default, '') || is_nullable v from information_schema.columns where table_schema = 'public'
  union all select 'fn', p.oid::regprocedure || md5(pg_get_functiondef(p.oid)) || coalesce(p.proacl::text, '') from pg_proc p where pronamespace = 'public'::regnamespace
  union all select 'trg', pg_get_triggerdef(oid) from pg_trigger where not tgisinternal and tgrelid in (select oid from pg_class where relnamespace = 'public'::regnamespace)
  union all select 'idx', indexdef from pg_indexes where schemaname = 'public'
  union all select 'con', conrelid::regclass || conname || pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace
  union all select 'pol', tablename || policyname || coalesce(qual, '') from pg_policies where schemaname = 'public'
  union all select 'acl', relname || coalesce(relacl::text, '') from pg_class where relnamespace = 'public'::regnamespace order by 1, 2`

await t('23 · Ensayo sin rastro, aplicación atómica y reversión completa: esquema e importes idénticos', async () => {
  for (const [n, sql] of Object.entries({ CORE, AUTO })) assert.doesNotMatch(sql, /^\s*(BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION)\s*;/im, n)
  const s = await shop(), id = await shiftAt(s.barber, at('2026-12-21T16:37'))
  await case83(s.barber, id)
  const S0 = await q(SNAPSHOT), data = `select (select jsonb_agg(to_jsonb(x) - 'close_source' - 'last_activity_at' order by id) from shifts x) s, (select jsonb_agg(x order by id) from service_logs x) l, (select jsonb_agg(to_jsonb(x) - 'auto_close_enabled' - 'auto_close_time' - 'auto_close_idle_minutes' - 'timezone' order by id) from tenants x) t`
  const D0 = await one(data)
  const c = await pool.connect()
  await c.query('BEGIN'); await c.query(CORE); await c.query(AUTO); await c.query('ROLLBACK'); c.release()
  assert.deepEqual(await q(SNAPSHOT), S0, 'el ensayo no deja rastro')
  await assert.rejects(pool.query(CORE + '\nSELECT 1/0;'))
  assert.deepEqual(await q(SNAPSHOT), S0, 'una falla no deja nada a medias')
  await pool.query(CORE); await pool.query(AUTO)
  assert.deepEqual(await one(data), D0, 'aplicar no cambia datos')
  await pool.query(REVERT.auto); await pool.query(REVERT.core)
  assert.deepEqual(await q(SNAPSHOT), S0)
  assert.deepEqual(await one(data), D0)
  // Revertir después de usarlo conserva el turno cerrado con sus importes.
  await pool.query(CORE); await pool.query(AUTO)
  await q(`update tenants set auto_close_enabled = true, timezone = $1`, [TZ])
  await run(at('2026-12-22T02:00'))
  await pool.query(REVERT.auto); await pool.query(REVERT.core)
  assert.deepEqual(await q(SNAPSHOT), S0)
  assert.deepEqual([(await shiftOf(id)).status, ...money(await shiftOf(id))], ['closed', ...EXPECTED83])
}, { migrate: false })

await t('24 · Nunca se duplican ingresos: 60 jornadas al azar con ventas, anulaciones y cierres en cualquier orden', async () => {
  let seed = 20261222
  const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
  const s = await shop({ auto: true })
  for (let d = 0; d < 60; d++) {
    const b = await s.addBarber('R' + d), id = await shiftAt(b, at('2026-12-21T14:00')), ids = []
    for (let step = 0; step < 12; step++) {
      const op = rnd(6), open = (await shiftOf(id)).status === 'open'
      if (op <= 2 && open) ids.push(await attend(b, id, at(`2026-12-21T${15 + Math.floor(step / 3)}:${10 + step}`), [20000, 7000, 0.01, 0][rnd(4)], { tip: rnd(2) * 1000.5, product: 15000 }))
      else if (op === 3) await closeDay(b, '2026-12-21')
      else if (op === 4 && ids.length) await q(`select void_attention($1, $2, null)`, [ids.splice(rnd(ids.length), 1)[0], s.owner.id])
      else if (op === 5 && rnd(3) === 0) await (rnd(2) ? closeShift(b, id) : run(at('2026-12-22T02:00')))
    }
    await Promise.all([closeDay(b, '2026-12-21'), closeShift(b, id), run(at('2026-12-22T02:00'))])
    await closeDay(b, '2026-12-21')
    const l = await one(`select count(*) filter (where price_charged > 0)::int n, coalesce(sum(price_charged),0) p, coalesce(sum(barber_earning),0) b, coalesce(sum(owner_earning),0) o from service_logs where shift_id = $1`, [id])
    const expected = [l.n, l.p, l.b, l.o]
    assert.deepEqual(money(await shiftOf(id)), expected, 'turno ' + d)
    assert.deepEqual(Object.values(await summary(b, '2026-12-21')), expected, 'resumen ' + d)
  }
})

await t('25 · Ejecuciones omitidas: la siguiente cierra todo lo pendiente, aunque hayan pasado días', async () => {
  const s = await shop({ auto: true }), b2 = await s.addBarber('Dos')
  const a = await shiftAt(s.barber, at('2026-12-18T16:00')), b = await shiftAt(b2, at('2026-12-20T16:00'))
  await case83(s.barber, a, '2026-12-18')
  assert.equal((await run(at('2026-12-22T11:37'))).closed, 2)
  const sh = await shiftOf(a)
  assert.deepEqual([...money(sh), sh.started_at, sh.closed_at], [...EXPECTED83, at('2026-12-18T16:00'), at('2026-12-22T11:37')])
  assert.equal((await shiftOf(b)).status, 'closed')
})

await t('Inconsistencia económica: queda abierto, avisa una sola vez y se cierra al corregirla', async () => {
  const s = await shop({ auto: true }), id = await shiftAt(s.barber, at('2026-12-21T16:00'))
  await case83(s.barber, id)
  await q(`update service_logs set barber_earning = barber_earning - 100 where ctid = (select ctid from service_logs limit 1)`)
  for (const h of ['02:00', '02:15', '02:30']) assert.equal((await run(at(`2026-12-22T${h}`))).blocked, 1)
  assert.equal((await shiftOf(id)).status, 'open')
  const ev = await q(`select kind, reason, issues from shift_close_events`)
  assert.deepEqual(ev, [{ kind: 'attention_needed', reason: 'economic_inconsistency', issues: ['attention_mismatch', 'split_mismatch'] }])
  await q(`update service_logs set barber_earning = barber_earning + 100 where price_charged <> barber_earning + owner_earning`)
  assert.equal((await run(at('2026-12-22T02:45'))).closed, 1)
  assert.deepEqual(money(await shiftOf(id)), EXPECTED83)
})

await t('Cada inconsistencia se detecta; una venta vieja sin detalle de productos no es una', async () => {
  const s = await shop({ auto: true }), other = await shop()
  const now = at('2026-12-22T02:00')
  const cases = {
    attention_mismatch: a => q(`delete from service_logs where appointment_id = $1`, [a]),
    products_mismatch: a => q(`update product_sales set line_total = 1 where appointment_id = $1`, [a]),
    foreign_rows: a => q(`update service_logs set tenant_id = $2 where appointment_id = $1`, [a, other.tenant]),
    orphan_lines: a => q(`update service_logs set appointment_id = null where appointment_id = $1`, [a]),
    unknown_status: a => q(`update service_logs set status = 'raro' where appointment_id = $1`, [a]),
  }
  for (const [issue, breakIt] of Object.entries(cases)) {
    const id = await shiftAt(await s.addBarber(issue), at('2026-12-21T16:00')), b = await one(`select barber_id id, tenant_id tenant from shifts where id = $1`, [id])
    const a = await attend(b, id, at('2026-12-21T17:00'), 20000, { product: 15000 })
    assert.deepEqual((await evaluate(id, now)).issues, [])
    await breakIt(a)
    const e = await evaluate(id, now)
    assert.equal(e.decision, 'blocked', issue); assert.ok(e.issues.includes(issue), `${issue}: ${e.issues}`)
  }
  const legacy = await shiftAt(s.barber, at('2026-12-21T16:00')), a = await attend(s.barber, legacy, at('2026-12-21T17:00'), 20000, { product: 15000 })
  await q(`delete from product_sales where appointment_id = $1`, [a])
  assert.equal((await evaluate(legacy, now)).decision, 'close')
})

await t('Horario inválido: si la hora cae con el local abierto, no cierra y avisa (también de noche)', async () => {
  for (const [open, close, time, valid] of [['14:00', '22:00', '18:00', false], ['14:00', '22:00', '22:00', true], ['20:00', '04:00', '02:00', false], ['20:00', '04:00', '04:00', true], ['09:00', '09:00', '02:00', false]]) {
    const s = await shop({ auto: true, open, close, time }), id = await shiftAt(s.barber, at('2026-12-20T14:30'))
    const e = await evaluate(id, at('2026-12-22T12:00'))
    assert.deepEqual([e.decision, e.reason], valid ? ['close', 'forgotten_shift'] : ['blocked', 'invalid_schedule'], `${open}-${close} ${time}`)
  }
})

await t('Apagado por defecto: nada se cierra, y apagarlo detiene todo', async () => {
  const s = await shop(), id = await shiftAt(s.barber, at('2026-12-10T16:00'))
  assert.deepEqual(await run(at('2026-12-22T02:00')), { closed: 0, waiting: 0, blocked: 0, failed: 0 })
  assert.equal((await evaluate(id, at('2026-12-22T02:00'))).reason, 'disabled')
  assert.deepEqual((await q(`select distinct auto_close_enabled e, auto_close_time::text t, auto_close_idle_minutes i from tenants`)), [{ e: false, t: '02:00:00', i: 90 }])
})

await t('Simulación: decisión, motivo e importes de cada turno, sin escribir nada, igual a lo que después pasa', async () => {
  const s = await shop(), b2 = await s.addBarber('Dos'), b3 = await s.addBarber('Tres')
  const a = await shiftAt(s.barber, at('2026-12-21T16:00')); await case83(s.barber, a)
  const b = await shiftAt(b2, at('2026-12-21T16:00')); await attend(b2, b, at('2026-12-22T01:00'), 20000)
  const c = await shiftAt(b3, at('2026-12-21T16:00')); await attend(b3, c, at('2026-12-21T17:00'), 20000); await q(`update service_logs set owner_earning = 1 where shift_id = $1`, [c])
  const dump = `select md5(string_agg(x, '')) h from (select shifts::text x from shifts union all select service_logs::text from service_logs union all select shift_close_events::text from shift_close_events union all select tenants::text from tenants order by 1) z`
  const before = await one(dump), now = at('2026-12-22T02:00')
  const preview = assume => q(`select shift_id, decision, reason, total_services, total_revenue, barber_earnings, owner_earnings, issues from auto_close_preview($1, $2, $3)`, [s.tenant, now, assume])
  assert.deepEqual((await preview(false)).map(r => r.reason), ['disabled', 'disabled', 'disabled'])
  const p = Object.fromEntries((await preview(true)).map(r => [r.shift_id, r]))
  assert.deepEqual([p[a].decision, ...money(p[a])], ['close', ...EXPECTED83])
  assert.deepEqual([p[b].decision, p[b].reason], ['wait', 'recent_activity'])
  assert.deepEqual([p[c].decision, p[c].reason, p[c].issues], ['blocked', 'economic_inconsistency', ['attention_mismatch', 'split_mismatch']])
  assert.deepEqual(await one(dump), before, 'no escribió nada')
  assert.deepEqual((await q(`select provolatile v from pg_proc where proname in ('auto_close_preview', 'auto_close_evaluate', 'shift_settlement')`)).map(r => r.v), ['s', 's', 's'])
  await q(`update tenants set auto_close_enabled = true, timezone = $2 where id = $1`, [s.tenant, TZ])
  assert.deepEqual(await run(now), { closed: 1, waiting: 1, blocked: 1, failed: 0 })
  assert.deepEqual(money(await shiftOf(a)), money(p[a]))
})

await t('Abrir turno: devuelve el activo de otro día (también pausado) y no crea otro', async () => {
  const s = await shop(), id = await shiftAt(s.barber, new Date(Date.now() - 2 * DAY).toISOString(), 'paused')
  const r = await call('open-shift', s.barber)
  assert.deepEqual([r.status, r.body.shift.id, r.body.shift.status], [200, id, 'paused'])
  assert.equal((await one(`select count(*)::int n from shifts`)).n, 1)
  await closeShift(s.barber, id)
  assert.equal((await call('open-shift', s.barber)).status, 200)
  const now = (await one(`select id from shifts where status = 'open'`)).id
  await closeShift(s.barber, now)
  assert.equal((await call('open-shift', s.barber)).status, 400, 'sigue siendo un turno por día')
})

await t('Abrir turno: si el de hoy se cerró solo, se puede abrir otro el mismo día; si lo cerró la persona, no', async () => {
  const s = await shop({ auto: true, time: '23:00' }), id = await shiftAt(s.barber, new Date().toISOString())
  await q(`update shifts set status = 'closed', closed_at = now(), close_source = 'auto' where id = $1`, [id])
  const r = await call('open-shift', s.barber)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.notEqual(r.body.shift.id, id)
  assert.equal((await sell(s.barber, s, r.body.shift.id)).status, 200, 'el cliente que llegó tarde se puede cobrar')
  await closeShift(s.barber, r.body.shift.id)
  assert.equal((await call('open-shift', s.barber)).status, 400)
})

await t('Horario sin cargar: el cierre automático no adivina; deja el turno abierto y avisa', async () => {
  for (const hours of [{ open: null }, { close: null }, { open: null, close: null }]) {
    const s = await shop({ auto: true, ...hours }), id = await shiftAt(s.barber, at('2026-12-21T16:37'))
    const e = await evaluate(id, at('2026-12-22T02:00'))
    assert.deepEqual([e.decision, e.reason], ['blocked', 'invalid_schedule'], JSON.stringify(hours))
    await run(at('2026-12-22T02:00'))
    assert.equal((await shiftOf(id)).status, 'open')
  }
})

await t('Numeración: cerrar el día no reinicia el número de servicio del turno', async () => {
  const s = await shop(), id = await shiftAt(s.barber, new Date().toISOString())
  await sell(s.barber, s, id); await sell(s.barber, s, id)
  await closeDay(s.barber, today())
  assert.equal((await sell(s.barber, s, id)).body.service_logs[0].service_number_today, 3)
})

await pool.end()
console.log(`shift close SQL: ${ok} escenarios OK, ${failed} con fallas`)
process.exit(failed ? 1 : 0)
