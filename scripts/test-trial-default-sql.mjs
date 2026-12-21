// Prueba la migración del período de prueba de 15 días en un Postgres descartable:
// las barberías existentes no cambian y solo las nuevas reciben 15 días.
//   PGTEST_URL=postgres://... node scripts/test-trial-default-sql.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import pg from 'pg'

const url = process.env.PGTEST_URL
assert.ok(url, 'PGTEST_URL is required (a disposable Postgres)')
const MIGRATION = readFileSync(new URL('../supabase/migrations/20261222110000_trial_15_days_new_tenants.sql', import.meta.url), 'utf8')
const db = new pg.Client({ connectionString: url })
await db.connect()
const q = async (sql, p) => (await db.query(sql, p)).rows

await db.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;')
// Copia de producción (columnas y trigger set_trial_end).
await db.query(`
CREATE TABLE public.tenants (id serial PRIMARY KEY, name text, created_at timestamptz NOT NULL DEFAULT now(),
  trial_days integer DEFAULT 14, trial_ends_at timestamptz, subscription_ends_at timestamptz, is_exempt_trial boolean DEFAULT false);
CREATE FUNCTION public.set_trial_end() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.trial_ends_at IS NULL THEN
    NEW.trial_ends_at := NEW.created_at + (NEW.trial_days || ' days')::INTERVAL;
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER trigger_set_trial_end BEFORE INSERT ON public.tenants FOR EACH ROW EXECUTE FUNCTION public.set_trial_end();`)

await q(`insert into tenants (name, created_at, trial_days, subscription_ends_at) values ('Existente', '2026-05-01', 30, '2027-01-06')`)
await q(`insert into tenants (name, created_at) values ('Prueba vieja', '2026-12-01')`)
const before = await q('select * from tenants order by id')
assert.equal(before[1].trial_days, 14)

await db.query(MIGRATION)
assert.deepEqual(await q('select * from tenants order by id'), before, 'ninguna barbería existente cambia')
await q(`insert into tenants (name, created_at) values ('Nueva', '2026-12-22T12:00:00Z')`)
const [nueva] = await q(`select trial_days, trial_ends_at from tenants where name = 'Nueva'`)
assert.equal(nueva.trial_days, 15)
assert.equal(nueva.trial_ends_at.toISOString(), '2027-01-06T12:00:00.000Z')
await db.end()
console.log('trial default SQL: existentes intactas, nuevas con 15 días — OK')
