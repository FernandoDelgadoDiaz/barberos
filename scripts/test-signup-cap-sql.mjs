// R-4: prueba el tope atómico de altas por hora en un Postgres descartable.
// Reproduce primero la carrera (contar e insertar por separado deja pasar 11) y
// después comprueba que con la migración dos altas simultáneas no superan 10.
//   PGTEST_URL=postgres://... node scripts/test-signup-cap-sql.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import pg from 'pg'

const url = process.env.PGTEST_URL
assert.ok(url, 'PGTEST_URL is required (a disposable Postgres)')
const MIGRATION = readFileSync(new URL('../supabase/migrations/20261223090000_signup_hourly_cap.sql', import.meta.url), 'utf8')
const admin = new pg.Client({ connectionString: url })
await admin.connect()
const q = async (sql, p) => (await admin.query(sql, p)).rows

const reset = async () => {
  await admin.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;')
  await admin.query(`DO $$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $$;`)
  await admin.query(`CREATE TABLE public.tenants (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text UNIQUE NOT NULL,
    name text, created_at timestamptz NOT NULL DEFAULT now(), trial_days integer DEFAULT 14)`)
  // La Barbería y altas viejas: no cuentan ni cambian.
  await q(`insert into tenants (slug, name, created_at, trial_days) values ('la-barberia', 'Existente', '2026-05-01', 30)`)
  for (let i = 0; i < 5; i++) await q(`insert into tenants (slug, created_at) values ($1, now() - interval '2 hours')`, ['vieja-' + i])
  for (let i = 0; i < 9; i++) await q(`insert into tenants (slug) values ($1)`, ['reciente-' + i])
}

// Dos conexiones independientes que hacen el "control previo" (contar) y después insertan,
// como create-tenant con dos instancias de la función a la vez.
const racers = async () => Promise.all([0, 1].map(async () => { const c = new pg.Client({ connectionString: url }); await c.connect(); return c }))
const race = async withPrecheck => {
  const [a, b] = await racers()
  const counts = await Promise.all([a, b].map(async c => Number((await c.query(`select count(*) from tenants where created_at >= now() - interval '1 hour'`)).rows[0].count)))
  if (withPrecheck) assert.deepEqual(counts, [9, 9], 'las dos ven lugar disponible')
  const results = await Promise.allSettled([a, b].map((c, i) => c.query(`insert into tenants (slug) values ($1)`, ['nueva-' + i])))
  await a.end(); await b.end()
  return results
}

// 1. Reproducción: sin la migración pasan las dos y quedan 11 en la última hora.
await reset()
let r = await race(true)
assert.deepEqual(r.map(x => x.status), ['fulfilled', 'fulfilled'])
assert.equal(Number((await q(`select count(*) from tenants where created_at >= now() - interval '1 hour'`))[0].count), 11)
console.log('  ✓ reproducido: contar e insertar por separado deja 11 altas')

// 2. Con la migración: una pasa y la otra recibe signup_rate_limited.
await reset()
const before = await q(`select * from tenants order by slug`)
await admin.query(MIGRATION)
assert.deepEqual(await q(`select * from tenants order by slug`), before, 'la migración no cambia ninguna fila')
r = await race(true)
assert.deepEqual(r.map(x => x.status).sort(), ['fulfilled', 'rejected'])
const rejected = r.find(x => x.status === 'rejected').reason
assert.match(rejected.message, /signup_rate_limited/)
assert.equal(rejected.code, 'P0001')
assert.equal(Number((await q(`select count(*) from tenants where created_at >= now() - interval '1 hour'`))[0].count), 10)
console.log('  ✓ con el trigger: dos altas simultáneas no superan 10')

// 3. Diez transacciones abiertas a la vez con 0 recientes: entran exactamente 10 de 12.
await admin.query(`delete from tenants where created_at >= now() - interval '1 hour'`)
const many = await Promise.all(Array.from({ length: 12 }, async () => { const c = new pg.Client({ connectionString: url }); await c.connect(); return c }))
await Promise.all(many.map(c => c.query('BEGIN')))
const res = await Promise.allSettled(many.map((c, i) => c.query(`insert into tenants (slug) values ($1)`, ['lote-' + i]).then(() => c.query('COMMIT'))))
await Promise.all(many.map(async c => { try { await c.query('ROLLBACK') } catch { /* ya cerrada */ } await c.end() }))
assert.equal(res.filter(x => x.status === 'fulfilled').length, 10)
assert.equal(Number((await q(`select count(*) from tenants where slug like 'lote-%'`))[0].count), 10)
console.log('  ✓ doce transacciones concurrentes: entran exactamente 10')

// 4. Las altas viejas no cuentan, las existentes no cambian, y no es invocable por RPC.
assert.equal((await q(`select trial_days from tenants where slug = 'la-barberia'`))[0].trial_days, 30)
const [{ anon, auth }] = await q(`select has_function_privilege('anon', 'public.enforce_signup_hourly_cap()', 'execute') anon,
  has_function_privilege('authenticated', 'public.enforce_signup_hourly_cap()', 'execute') auth`)
assert.deepEqual([anon, auth], [false, false])
console.log('  ✓ La Barbería intacta y la función no se expone como RPC')
await admin.end()
console.log('signup cap SQL: OK')
