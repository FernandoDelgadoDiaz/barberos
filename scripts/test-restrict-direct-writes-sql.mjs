// Tests supabase/migrations/20261221120000_restrict_direct_writes.sql against a real
// Postgres. Starts from the production policies (copied below), shows the problem,
// applies the migration and checks: every read stays identical, direct writes are
// gone, the owner still manages daily expenses, service_role still writes.
//   PGTEST_URL=postgres://postgres@localhost:5432/postgres node scripts/test-restrict-direct-writes-sql.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import pg from 'pg'

const url = process.env.PGTEST_URL
assert.ok(url, 'PGTEST_URL is required (a disposable Postgres)')
const SCHEMA = readFileSync(new URL('./support/void-attention-schema.sql', import.meta.url), 'utf8')
const VOID_MIGRATION = readFileSync(new URL('../supabase/migrations/20261206000000_owner_void_attention.sql', import.meta.url), 'utf8')
const MIGRATION = readFileSync(new URL('../supabase/migrations/20261221120000_restrict_direct_writes.sql', import.meta.url), 'utf8')

// Policies as they are in production before the migration (pg_policies, 21/12/2026).
const PRODUCTION_POLICIES = `
CREATE TABLE public.daily_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, owner_id uuid NOT NULL,
  amount numeric NOT NULL, description text NOT NULL, expense_date date NOT NULL, created_at timestamptz DEFAULT now());
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS is_active boolean DEFAULT true;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
ALTER ROLE service_role BYPASSRLS;
ALTER TABLE public.service_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_expenses ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_own_logs ON public.service_logs FOR ALL TO authenticated
  USING (tenant_id IN (SELECT profiles.tenant_id FROM profiles WHERE profiles.user_id = auth.uid()))
  WITH CHECK (tenant_id IN (SELECT profiles.tenant_id FROM profiles WHERE profiles.user_id = auth.uid()));
CREATE POLICY tenant_isolation ON public.appointments FOR ALL TO public
  USING (tenant_id = (SELECT profiles.tenant_id FROM profiles WHERE profiles.user_id = auth.uid()));
CREATE POLICY tenant_isolation ON public.shifts FOR ALL TO public
  USING (tenant_id = (SELECT profiles.tenant_id FROM profiles WHERE profiles.user_id = auth.uid()));
CREATE POLICY tenant_own_summaries ON public.daily_summaries FOR ALL TO authenticated
  USING (tenant_id IN (SELECT profiles.tenant_id FROM profiles WHERE profiles.user_id = auth.uid()))
  WITH CHECK (tenant_id IN (SELECT profiles.tenant_id FROM profiles WHERE profiles.user_id = auth.uid()));
CREATE POLICY owners_manage_own_expenses ON public.daily_expenses FOR ALL TO authenticated
  USING (tenant_id IN (SELECT profiles.tenant_id FROM profiles WHERE profiles.user_id = auth.uid()))
  WITH CHECK (tenant_id IN (SELECT profiles.tenant_id FROM profiles WHERE profiles.user_id = auth.uid()));
`

const db = new pg.Client({ connectionString: url })
await db.connect()
const q = async (sql, params) => (await db.query(sql, params)).rows

const U = {
  ownerA: '00000000-0000-4000-8000-0000000000a0', barberA1: '00000000-0000-4000-8000-0000000000a1',
  barberA2: '00000000-0000-4000-8000-0000000000a2', ownerB: '00000000-0000-4000-8000-0000000000b0',
}
const TABLES = ['service_logs', 'appointments', 'shifts', 'daily_summaries', 'daily_expenses']
const ROLE_OF = { ownerA: 'owner', barberA1: 'barber', barberA2: 'barber', ownerB: 'owner' }

async function reset() {
  await db.query('RESET ROLE')
  await db.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; DROP SCHEMA IF EXISTS auth CASCADE;')
  await db.query(SCHEMA)
  await db.query(VOID_MIGRATION)
  await db.query(PRODUCTION_POLICIES)
  const [a] = await q(`insert into tenants (name, commission_rules) values ('A', '{"rules":[],"resets_daily":true}') returning id`)
  const [b] = await q(`insert into tenants (name, commission_rules) values ('B', '{"rules":[],"resets_daily":true}') returning id`)
  const P = {}
  for (const [k, uid] of Object.entries(U)) {
    const [p] = await q('insert into profiles (tenant_id, user_id, role, display_name) values ($1,$2,$3,$4) returning id', [k.endsWith('B') ? b.id : a.id, uid, ROLE_OF[k], k])
    P[k] = p.id
  }
  for (const [k, t] of [['barberA1', a.id], ['barberA2', a.id], ['ownerB', b.id]]) {
    const [sh] = await q('insert into shifts (tenant_id, barber_id) values ($1,$2) returning id', [t, P[k]])
    const [ap] = await q('insert into appointments (tenant_id, barber_id, shift_id, attention_number, total_price, total_barber_earning, total_owner_earning) values ($1,$2,$3,1,20000,10000,10000) returning id', [t, P[k], sh.id])
    await q(`insert into service_logs (tenant_id, barber_id, price_charged, barber_earning, owner_earning, service_number_today, started_at, shift_id, appointment_id) values ($1,$2,20000,10000,10000,1,now(),$3,$4)`, [t, P[k], sh.id, ap.id])
    await q(`insert into daily_summaries (tenant_id, barber_id, summary_date, total_services, total_revenue) values ($1,$2,current_date,1,20000)`, [t, P[k]])
  }
  await q(`insert into daily_expenses (tenant_id, owner_id, amount, description, expense_date) values ($1,$2,500,'Café',current_date), ($3,$4,900,'Toallas',current_date)`, [a.id, P.ownerA, b.id, P.ownerB])
  return { a: a.id, b: b.id, P }
}

// Runs fn as a logged-in user (role authenticated + auth.uid()), always resetting.
async function as(user, fn) {
  await db.query('BEGIN')
  try {
    await db.query(`SET LOCAL ROLE ${user === 'anon' ? 'anon' : 'authenticated'}`)
    await db.query(`SELECT set_config('test.uid', $1, true)`, [user === 'anon' ? '' : U[user]])
    return await fn()
  } finally {
    await db.query('ROLLBACK')
  }
}
const counts = user => as(user, async () => {
  const out = {}
  for (const t of TABLES) out[t] = Number((await q(`select count(*) c from ${t}`))[0].c)
  return out
})
const tryWrite = async (sql, params) => {
  try { const r = await db.query(sql, params); return { rows: r.rowCount } } catch (e) { return { error: e.message } }
}

let n = 0
async function t(name, fn) { const ctx = await reset(); await fn(ctx); n++; console.log(`  ✓ ${name}`) }

await t('Con las políticas actuales, un barbero puede modificar y borrar la caja de otro barbero (problema reproducido)', async () => {
  const upd = await as('barberA1', () => tryWrite('update service_logs set barber_earning = 999999 where barber_id <> (select id from profiles where user_id = auth.uid())'))
  assert.equal(upd.rows, 1)
  const del = await as('barberA1', () => tryWrite('delete from daily_summaries'))
  assert.equal(del.rows, 2, 'borra también el cierre del otro barbero')
})

await t('Después de la migración, cada usuario lee exactamente lo mismo que antes', async () => {
  const before = {}
  for (const u of ['ownerA', 'barberA1', 'barberA2', 'ownerB', 'anon']) before[u] = await counts(u)
  await db.query(MIGRATION)
  for (const u of Object.keys(before)) assert.deepEqual(await counts(u), before[u], `lecturas de ${u}`)
  assert.deepEqual(before.barberA1, { service_logs: 2, appointments: 2, shifts: 2, daily_summaries: 2, daily_expenses: 1 })
  assert.deepEqual(before.ownerB, { service_logs: 1, appointments: 1, shifts: 1, daily_summaries: 1, daily_expenses: 1 })
  assert.deepEqual(before.anon, { service_logs: 0, appointments: 0, shifts: 0, daily_summaries: 0, daily_expenses: 0 })
})

await t('Después de la migración, ni barberos ni el dueño escriben la caja por la API', async ({ a, P }) => {
  await db.query(MIGRATION)
  for (const user of ['barberA1', 'ownerA']) {
    for (const table of ['service_logs', 'appointments', 'shifts', 'daily_summaries']) {
      const upd = await as(user, () => tryWrite(`update ${table} set tenant_id = tenant_id`))
      assert.equal(upd.rows, 0, `${user} update ${table}`)
      const del = await as(user, () => tryWrite(`delete from ${table}`))
      assert.equal(del.rows, 0, `${user} delete ${table}`)
    }
    const ins = await as(user, () => tryWrite('insert into shifts (tenant_id, barber_id) values ($1, $2)', [a, P.barberA1]))
    assert.match(ins.error ?? '', /row-level security/, `${user} insert shifts`)
    const insLog = await as(user, () => tryWrite(`insert into service_logs (tenant_id, barber_id, price_charged, barber_earning, owner_earning, service_number_today, started_at) values ($1,$2,1,1,0,1,now())`, [a, P.barberA1]))
    assert.match(insLog.error ?? '', /row-level security/, `${user} insert service_logs`)
  }
  await db.query('RESET ROLE')
  assert.equal(Number((await q('select count(*) c from service_logs'))[0].c), 3, 'nothing changed')
})

await t('Gastos del día: el dueño los sigue cargando y borrando; el barbero no', async ({ a, b, P }) => {
  await db.query(MIGRATION)
  const own = await as('ownerA', async () => {
    const ins = await tryWrite(`insert into daily_expenses (tenant_id, owner_id, amount, description, expense_date) values ($1,$2,300,'Gel',current_date)`, [a, P.ownerA])
    const del = await tryWrite(`delete from daily_expenses where description = 'Café'`)
    const other = await tryWrite(`insert into daily_expenses (tenant_id, owner_id, amount, description, expense_date) values ($1,$2,1,'x',current_date)`, [b, P.ownerA])
    return { ins, del, other }
  })
  assert.equal(own.ins.rows, 1)
  assert.equal(own.del.rows, 1)
  assert.match(own.other.error ?? '', /row-level security/, 'no puede cargar gastos en otra barbería')
  // Each attempt in its own transaction: a rejected INSERT aborts the rest of it.
  const barber = {
    ins: await as('barberA1', () => tryWrite(`insert into daily_expenses (tenant_id, owner_id, amount, description, expense_date) values ($1,$2,1,'x',current_date)`, [a, P.barberA1])),
    del: await as('barberA1', () => tryWrite(`delete from daily_expenses`)),
    upd: await as('barberA1', () => tryWrite(`update daily_expenses set amount = 0`)),
  }
  assert.match(barber.ins.error ?? '', /row-level security/)
  assert.equal(barber.del.rows, 0)
  assert.equal(barber.upd.rows, 0)
})

await t('Las funciones del servidor (service_role) siguen escribiendo, y la anulación del dueño sigue funcionando', async ({ a, P }) => {
  await db.query(MIGRATION)
  await db.query('BEGIN')
  await db.query('SET LOCAL ROLE service_role')
  const r = await tryWrite('update service_logs set barber_earning = barber_earning where tenant_id = $1', [a])
  await db.query('ROLLBACK')
  assert.equal(r.rows, 2)
  const [ap] = await q('select id from appointments where barber_id = $1', [P.barberA1])
  const [res] = await q('select void_attention($1, $2, $3) r', [ap.id, P.ownerA, 'prueba'])
  assert.equal(res.r.voided_appointment_id, ap.id)
})

await db.end()
console.log(`restrict direct writes SQL: ${n} escenarios OK`)
