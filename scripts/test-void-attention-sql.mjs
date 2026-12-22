// Tests the REAL migration supabase/migrations/20261206000000_owner_void_attention.sql
// against a real Postgres (schema copy in scripts/support/void-attention-schema.sql).
// Each scenario starts from an empty schema. Never touches production.
//   PGTEST_URL=postgres://postgres@localhost:5432/postgres node scripts/test-void-attention-sql.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import pg from 'pg'
import { splitAttention, toCents } from '../src/utils/commissionSplit.ts'

const url = process.env.PGTEST_URL
assert.ok(url, 'PGTEST_URL is required (a disposable Postgres)')
const SCHEMA = readFileSync(new URL('./support/void-attention-schema.sql', import.meta.url), 'utf8')
// Las dos migraciones, en orden: la original y la que la reemplaza con el reparto
// en centavos (P-5). VOID_SQL_ONLY_ORIGINAL=1 prueba solo la original.
const MIGRATION = [
  '../supabase/migrations/20261206000000_owner_void_attention.sql',
  ...(process.env.VOID_SQL_ONLY_ORIGINAL ? [] : ['../supabase/migrations/20261222090000_void_attention_cents.sql']),
].map(f => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n')

const db = new pg.Client({ connectionString: url })
await db.connect()
const q = async (sql, params) => (await db.query(sql, params)).rows
const num = v => Number(v)

// Real tenant tiers: 1-3 → 50/50, 4th → 100% barber, 5+ → 50/50.
const RULES = { resets_daily: true, rules: [
  { from_service: 1, to_service: 3, barber_pct: 50, owner_pct: 50 },
  { from_service: 4, to_service: 4, barber_pct: 100, owner_pct: 0 },
  { from_service: 5, to_service: null, barber_pct: 50, owner_pct: 50 },
] }

async function reset() {
  await db.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; DROP SCHEMA IF EXISTS auth CASCADE;')
  await db.query(SCHEMA)
  await db.query(MIGRATION)
}

// Seeds a tenant with an owner and a barber, and an open shift.
async function seed({ barberRole = 'barber', earningMode = 'tenant_rules' } = {}) {
  const [t] = await q(`insert into tenants (name, commission_rules) values ('Barbería', $1) returning id`, [RULES])
  const [other] = await q(`insert into tenants (name, commission_rules) values ('Otra', $1) returning id`, [RULES])
  const [owner] = await q(`insert into profiles (tenant_id, role, display_name) values ($1, 'owner', 'Gus') returning id`, [t.id])
  const [otherOwner] = await q(`insert into profiles (tenant_id, role, display_name) values ($1, 'owner', 'Ajeno') returning id`, [other.id])
  const [barber] = await q(`insert into profiles (tenant_id, role, display_name, works_as_barber, earning_mode) values ($1, $2, 'Pollo', true, $3) returning id`, [t.id, barberRole, earningMode])
  const [shift] = await q(`insert into shifts (tenant_id, barber_id, started_at) values ($1, $2, '2026-12-05T18:55:00Z') returning id`, [t.id, barber.id])
  return { tenant: t.id, owner: owner.id, otherOwner: otherOwner.id, barber: barber.id, shift: shift.id, earningMode, barberRole, n: 0, minute: 0 }
}

// Registers an attention with the same math log-service uses.
async function attend(s, { services = [], tip = 0, products = [], pay = 'efectivo' }) {
  s.minute += 1
  const at = new Date(Date.UTC(2026, 11, 5, 19, s.minute)).toISOString()
  const [{ count: apptCount }] = await q('select count(*)::int as count from appointments where shift_id = $1', [s.shift])
  const [{ count: billable }] = await q('select count(*)::int as count from appointments where shift_id = $1 and total_price > 0', [s.shift])
  const [{ count: svcCount }] = await q(`select count(*)::int as count from service_logs where shift_id = $1 and status = 'completed' and price_charged > 0`, [s.shift])
  const total = services.reduce((a, b) => a + b, 0)
  const others = products.reduce((a, p) => a + p.price * (p.qty ?? 1), 0)
  const tier = billable + 1
  const rule = RULES.rules.find(r => tier >= r.from_service && (r.to_service === null || tier <= r.to_service))
  const owner100 = s.barberRole === 'owner' && s.earningMode === 'owner_100'
  const cb = owner100 ? total : total * rule.barber_pct / 100
  const co = owner100 ? 0 : total * rule.owner_pct / 100
  const [appt] = await q(`insert into appointments (tenant_id, barber_id, shift_id, attention_number, total_price, total_barber_earning, total_owner_earning, started_at, created_at)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$8) returning id`, [s.tenant, s.barber, s.shift, apptCount + 1, total, cb + tip, co + others, at])
  const rows = services.length ? services.map((p, i) => ({ price: p, b: cb * p / total + (i === 0 ? tip : 0), o: co * p / total + (i === 0 ? others : 0), tip: i === 0 ? tip : 0, others: i === 0 ? others : 0, n: svcCount + i + 1 }))
    : [{ price: 0, b: tip, o: others, tip, others, n: 0 }]
  for (const [i, r] of rows.entries()) {
    await q(`insert into service_logs (tenant_id, barber_id, price_charged, barber_earning, owner_earning, service_number_today, started_at, created_at, shift_id, appointment_id, payment_method, tip_amount, others_amount)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, [s.tenant, s.barber, r.price, r.b, r.o, r.n, at, new Date(Date.parse(at) + i).toISOString(), s.shift, appt.id, pay, r.tip, r.others])
  }
  for (const p of products) {
    await q(`insert into product_sales (tenant_id, appointment_id, barber_id, product_name, unit_price, quantity, line_total, sold_at) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [s.tenant, appt.id, s.barber, p.name, p.price, p.qty ?? 1, p.price * (p.qty ?? 1), at])
  }
  return appt.id
}

const voidIt = (apptId, ownerId, reason = null) => q('select void_attention($1, $2, $3) as r', [apptId, ownerId, reason]).then(r => r[0].r)
const appts = s => q('select id, attention_number n, total_price::float p, total_barber_earning::float b, total_owner_earning::float o from appointments where shift_id = $1 order by created_at', [s.shift])
const logs = s => q('select appointment_id, service_number_today n, price_charged::float p, barber_earning::float b, owner_earning::float o, tip_amount::float tip from service_logs where shift_id = $1 order by created_at', [s.shift])

let count = 0
async function t(name, fn) { await reset(); await fn(); count++; console.log(`  ✓ ${name}`) }

await t('Caso real: se anula la 3ª (repetida), se renumera y la comisión de las posteriores sigue el nuevo orden', async () => {
  const s = await seed()
  const a1 = await attend(s, { services: [20000] })
  const a2 = await attend(s, { services: [25000], tip: 10500, products: [{ name: 'Monster', price: 4500 }] })
  const a3 = await attend(s, { services: [25000], tip: 10500, products: [{ name: 'Monster', price: 4500 }] })
  const a4 = await attend(s, { services: [20000] })
  const a5 = await attend(s, { services: [20000], pay: 'transferencia' })
  assert.deepEqual((await appts(s)).map(a => [a.n, a.b, a.o]), [[1, 10000, 10000], [2, 23000, 17000], [3, 23000, 17000], [4, 20000, 0], [5, 10000, 10000]])

  const r = await voidIt(a3, s.owner, 'Cargada dos veces')
  assert.equal(r.recalculated_appointments, 2)
  assert.equal(r.barber_name, 'Pollo')

  const after = await appts(s)
  assert.deepEqual(after.map(a => a.id), [a1, a2, a4, a5])
  // 17:29 pasa a ser la 3ª (50/50) y 18:09 la 4ª (100% barbero). Las anteriores, iguales.
  assert.deepEqual(after.map(a => [a.n, a.p, a.b, a.o]), [[1, 20000, 10000, 10000], [2, 25000, 23000, 17000], [3, 20000, 10000, 10000], [4, 20000, 20000, 0]])
  assert.deepEqual((await logs(s)).map(l => [l.n, l.b, l.o]), [[1, 10000, 10000], [2, 23000, 17000], [3, 10000, 10000], [4, 20000, 0]])
  assert.equal((await q('select count(*)::int c from product_sales where appointment_id = $1', [a3]))[0].c, 0)
  assert.equal((await q('select count(*)::int c from product_sales'))[0].c, 1, 'the Monster of #2 stays')

  const [audit] = await q('select * from voided_attentions')
  assert.equal(audit.appointment_id, a3)
  assert.equal(audit.voided_by, s.owner)
  assert.equal(audit.reason, 'Cargada dos veces')
  assert.equal(num(audit.snapshot.appointment.total_price), 25000)
  assert.equal(audit.snapshot.service_logs.length, 1)
  assert.equal(num(audit.snapshot.service_logs[0].tip_amount), 10500)
  assert.equal(audit.snapshot.product_sales[0].product_name, 'Monster')
})

await t('Anular la última no recalcula nada y no toca las anteriores', async () => {
  const s = await seed()
  await attend(s, { services: [20000] })
  const last = await attend(s, { services: [20000] })
  const before = await appts(s)
  const r = await voidIt(last, s.owner)
  assert.equal(r.recalculated_appointments, 0)
  assert.deepEqual(await appts(s), before.slice(0, 1))
})

await t('Otro dueño (otra barbería) o un barbero: prohibido y no cambia nada', async () => {
  const s = await seed()
  const a = await attend(s, { services: [20000], products: [{ name: 'Cera', price: 15000 }] })
  await assert.rejects(voidIt(a, s.otherOwner), /forbidden/)
  await assert.rejects(voidIt(a, s.barber), /forbidden/)
  assert.equal((await appts(s)).length, 1)
  assert.equal((await q('select count(*)::int c from product_sales'))[0].c, 1)
  assert.equal((await q('select count(*)::int c from voided_attentions'))[0].c, 0)
})

// R-11: es lo que la portada le promete al dueño sobre cambiar las comisiones.
await t('Cambiar las reglas no toca lo registrado; al anular, las siguientes del turno usan las reglas vigentes', async () => {
  const s = await seed()
  const first = await attend(s, { services: [10000] })
  await attend(s, { services: [10000] })
  const before = await appts(s)
  assert.deepEqual(before.map(a => [a.b, a.o]), [[5000, 5000], [5000, 5000]])
  const rules = { resets_daily: true, rules: [{ from_service: 1, to_service: null, barber_pct: 70, owner_pct: 30 }] }
  await q('update tenants set commission_rules = $1 where id = $2', [rules, s.tenant])
  assert.deepEqual(await appts(s), before, 'guardar reglas nuevas no recalcula')
  await voidIt(first, s.owner)
  assert.deepEqual((await appts(s)).map(a => [a.n, a.b, a.o]), [[1, 7000, 3000]])
})

await t('Atención inexistente: error claro', async () => {
  const s = await seed()
  await assert.rejects(voidIt('00000000-0000-4000-8000-000000000000', s.owner), /appointment_not_found/)
})

await t('Atención con dos servicios posterior a la anulada: reparte la comisión y la propina queda en el primero', async () => {
  const s = await seed()
  await attend(s, { services: [20000] })
  await attend(s, { services: [20000] })
  const gone = await attend(s, { services: [20000] })
  await attend(s, { services: [20000] }) // 4ª → 100%
  const multi = await attend(s, { services: [20000, 10000], tip: 3000 }) // 5ª → 50/50
  await voidIt(gone, s.owner)
  const a = (await appts(s)).find(x => x.id === multi)
  // Pasa a ser la 4ª: 100% barbero de 30.000 + 3.000 de propina.
  assert.deepEqual([a.n, a.b, a.o], [4, 33000, 0])
  const l = (await logs(s)).filter(x => x.appointment_id === multi)
  assert.deepEqual(l.map(x => [x.n, x.p, x.b, x.o, x.tip]), [[4, 20000, 23000, 0, 3000], [5, 10000, 10000, 0, 0]])
})

await t('Anular una venta solo de productos: renumera pero no cambia tramos', async () => {
  const s = await seed()
  await attend(s, { services: [20000] })
  const sale = await attend(s, { products: [{ name: 'Coca', price: 2000 }] })
  await attend(s, { services: [20000] })
  const before = (await appts(s)).filter(a => a.id !== sale)
  await voidIt(sale, s.owner)
  const after = await appts(s)
  assert.deepEqual(after.map(a => a.n), [1, 2])
  assert.deepEqual(after.map(a => [a.b, a.o]), before.map(a => [a.b, a.o]))
})

await t('Barbero dueño con 100%: las posteriores siguen 100% para él', async () => {
  const s = await seed({ barberRole: 'owner', earningMode: 'owner_100' })
  const gone = await attend(s, { services: [20000] })
  await attend(s, { services: [25000], tip: 1000 })
  await voidIt(gone, s.owner)
  const [a] = await appts(s)
  assert.deepEqual([a.n, a.b, a.o], [1, 26000, 0])
})

await t('Turno y día ya cerrados: recalcula sus totales', async () => {
  const s = await seed()
  await attend(s, { services: [20000] })
  const gone = await attend(s, { services: [25000], tip: 10500, products: [{ name: 'Monster', price: 4500 }] })
  await attend(s, { services: [20000] })
  await q(`update shifts set status = 'closed', closed_at = now(), total_services = 3, total_revenue = 65000, barber_earnings = 0, owner_earnings = 0 where id = $1`, [s.shift])
  await q(`update service_logs set status = 'closed' where shift_id = $1`, [s.shift])
  await q(`insert into daily_summaries (tenant_id, barber_id, summary_date, total_services, total_revenue, barber_earnings, owner_earnings) values ($1, $2, '2026-12-05', 3, 65000, 0, 0)`, [s.tenant, s.barber])
  const r = await voidIt(gone, s.owner)
  assert.equal(r.shift_closed, true)
  const [sh] = await q('select total_services, total_revenue::float rev, barber_earnings::float b, owner_earnings::float o from shifts where id = $1', [s.shift])
  assert.deepEqual([sh.total_services, sh.rev, sh.b, sh.o], [2, 40000, 20000, 20000])
  const [d] = await q('select total_services, total_revenue::float rev, barber_earnings::float b, owner_earnings::float o from daily_summaries')
  assert.deepEqual([d.total_services, d.rev, d.b, d.o], [2, 40000, 20000, 20000])
})

await t('Solo el servidor puede ejecutarla: anon y authenticated no', async () => {
  const s = await seed()
  const a = await attend(s, { services: [20000] })
  for (const role of ['anon', 'authenticated']) {
    await db.query(`set role ${role}`)
    try {
      await assert.rejects(db.query('select public.void_attention($1::uuid, $2::uuid, null)', [a, s.owner]), /permission denied/)
    } finally {
      await db.query('reset role')
    }
  }
  assert.equal((await appts(s)).length, 1)
})

await t('P-5: al recalcular con centavos, barbero + dueño = cobrado y coincide con log-service', async () => {
  const s = await seed()
  const gone = await attend(s, { services: [0.01] })
  await attend(s, { services: [0.01] })
  await attend(s, { services: [0.01] })
  // Pasa de 4ª (100% barbero) a 3ª (50/50) al anular la primera.
  const later = await attend(s, { services: [0.01, 0.01, 0.01], tip: 0.05, products: [{ name: 'Agua', price: 0.1, qty: 3 }] })
  await voidIt(gone, s.owner)
  const [a] = (await appts(s)).filter(x => x.id === later)
  const ls = (await logs(s)).filter(l => l.appointment_id === later)
  const c = v => Math.round(v * 100)
  const expected = splitAttention({ pricesCents: [1, 1, 1], tipCents: 5, othersCents: 30, barberPct: 50, ownerPct: 50 })
  assert.deepEqual([a.n, c(a.b), c(a.o)], [3, expected.totalBarberCents, expected.totalOwnerCents])
  assert.equal(c(a.b) + c(a.o), 3 + 5 + 30)
  assert.deepEqual(ls.map(l => [c(l.b), c(l.o)]), expected.lines.map(l => [l.barberCents, l.ownerCents]))
})

await t('P-5: La Barbería (pesos enteros) da exactamente lo mismo que la migración original', async () => {
  const s = await seed()
  const gone = await attend(s, { services: [20000] })
  await attend(s, { services: [25000], tip: 10500, products: [{ name: 'Monster', price: 4500 }] })
  await attend(s, { services: [20000] })
  await attend(s, { services: [20000, 5000] })
  await attend(s, { services: [15000], tip: 1000 })
  await voidIt(gone, s.owner)
  const got = [await appts(s), await logs(s)]
  // Lo mismo con la función original.
  await db.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; DROP SCHEMA IF EXISTS auth CASCADE;')
  await db.query(SCHEMA)
  await db.query(readFileSync(new URL('../supabase/migrations/20261206000000_owner_void_attention.sql', import.meta.url), 'utf8'))
  const s2 = await seed()
  const gone2 = await attend(s2, { services: [20000] })
  await attend(s2, { services: [25000], tip: 10500, products: [{ name: 'Monster', price: 4500 }] })
  await attend(s2, { services: [20000] })
  await attend(s2, { services: [20000, 5000] })
  await attend(s2, { services: [15000], tip: 1000 })
  await voidIt(gone2, s2.owner)
  const strip = ([as, ls]) => [as.map(({ id, ...x }) => x), ls.map(({ appointment_id, ...x }) => x)]
  assert.deepEqual(strip(got), strip([await appts(s2), await logs(s2)]))
})

await t('P-5 (2ª auditoría): extremo numérico, 50 millones al 50% sin desbordar bigint', async () => {
  const s = await seed()
  const gone = await attend(s, { services: [1] })
  await attend(s, { services: [1] })
  await attend(s, { services: [1] })
  // 4ª (100% barbero) que pasa a 3ª (50/50) al anular: se recalcula con importes máximos.
  const later = await attend(s, { services: [50_000_000, 49_999_999.99] })
  await voidIt(gone, s.owner)
  const [a] = (await appts(s)).filter(x => x.id === later)
  const ls = (await logs(s)).filter(l => l.appointment_id === later)
  const c = v => Math.round(v * 100)
  const expected = splitAttention({ pricesCents: [5_000_000_000, 4_999_999_999], tipCents: 0, othersCents: 0, barberPct: 50, ownerPct: 50 })
  assert.deepEqual([a.n, c(a.b), c(a.o)], [3, expected.totalBarberCents, expected.totalOwnerCents])
  assert.equal(c(a.b) + c(a.o), 9_999_999_999)
  assert.deepEqual(ls.map(l => [c(l.b), c(l.o)]), expected.lines.map(l => [l.barberCents, l.ownerCents]))
})

await t('P-5 (2ª auditoría): a igual fracción el centavo va a la primera línea cargada, como en la caja', async () => {
  const s = await seed()
  const gone = await attend(s, { services: [1] })
  await attend(s, { services: [1] })
  await attend(s, { services: [1] })
  const later = await attend(s, { services: [0.01, 0.01, 0.01] })
  // Misma hora en las tres líneas e ids en orden inverso al de carga: solo el orden
  // de carga (service_number_today) reproduce el desempate de log-service.
  const lines = await q('select id from service_logs where appointment_id = $1 order by service_number_today', [later])
  const [{ created_at: same }] = await q('select min(created_at) as created_at from service_logs where appointment_id = $1', [later])
  for (const [i, l] of lines.entries()) {
    await q('update service_logs set id = $1, created_at = $2 where id = $3', [`${'fedcba'[i]}0000000-0000-4000-8000-000000000000`, same, l.id])
  }
  await voidIt(gone, s.owner)
  // Lectura por id (f…, e…, d… = 1ª, 2ª, 3ª cargada): la anulación también renumera
  // service_number_today, así que no sirve para identificar las líneas.
  const ls = await q('select barber_earning::float b, owner_earning::float o from service_logs where appointment_id = $1 order by id desc', [later])
  const c = v => Math.round(v * 100)
  const expected = splitAttention({ pricesCents: [1, 1, 1], tipCents: 0, othersCents: 0, barberPct: 50, ownerPct: 50 })
  assert.deepEqual(ls.map(l => [c(l.b), c(l.o)]), expected.lines.map(l => [l.barberCents, l.ownerCents]))
})

await db.end()
console.log(`void_attention SQL: ${count} escenarios OK`)
