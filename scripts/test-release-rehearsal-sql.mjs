// Ensayo de la publicación en un Postgres DESCARTABLE (nunca producción).
// Parte del estado de producción (función de anulación de 20261206000000, sin
// tope de altas, prueba de 14 días) y comprueba, con la foto de
// scripts/release/snapshot.sql:
//   1. Ninguna migración pendiente trae BEGIN/COMMIT propios.
//   2. Reproducción: un archivo con COMMIT propio, ensayado dentro de
//      BEGIN ... ROLLBACK, queda aplicado igual (hallazgo de OpenAI sobre P-2).
//   3. Ensayo: cada migración dentro de BEGIN ... ROLLBACK no deja rastro.
//   4. Aplicación definitiva atómica: si una sentencia falla, no queda nada.
//   5. Aplicación en el orden del procedimiento y reversión en orden inverso con
//      scripts/release/revert-*.sql: la foto vuelve a ser idéntica a la inicial.
//   PGTEST_URL=postgres://... node scripts/test-release-rehearsal-sql.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import pg from 'pg'

const url = process.env.PGTEST_URL
assert.ok(url, 'PGTEST_URL is required (a disposable Postgres)')
const read = f => readFileSync(new URL(f, import.meta.url), 'utf8')
const SCHEMA = read('./support/void-attention-schema.sql')
const PRODUCTION_VOID = read('../supabase/migrations/20261206000000_owner_void_attention.sql')
const SNAPSHOT = read('./release/snapshot.sql')
const M = {
  void: read('../supabase/migrations/20261222090000_void_attention_cents.sql'),
  cap: read('../supabase/migrations/20261223090000_signup_hourly_cap.sql'),
  trial: read('../supabase/migrations/20261222110000_trial_15_days_new_tenants.sql'),
}
const REVERT = {
  void: read('./release/revert-void-attention-cents.sql'),
  cap: read('./release/revert-signup-hourly-cap.sql'),
  trial: read('./release/revert-trial-15-days.sql'),
}

const db = new pg.Client({ connectionString: url })
await db.connect()
db.on('notice', () => {})
const snap = async () => (await db.query(SNAPSHOT)).rows
const byName = rows => Object.fromEntries(rows.map(r => [`${r.kind}:${r.name}`, r]))

async function productionState() {
  await db.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; DROP SCHEMA IF EXISTS auth CASCADE;')
  await db.query(SCHEMA)
  // Columnas de tenants que usan el tope y la prueba gratuita, como en producción.
  await db.query(`ALTER TABLE public.tenants ADD COLUMN slug text UNIQUE,
    ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(), ADD COLUMN trial_days integer DEFAULT 14,
    ADD COLUMN trial_ends_at timestamptz;
  CREATE FUNCTION public.set_trial_end() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF NEW.trial_ends_at IS NULL THEN NEW.trial_ends_at := NEW.created_at + (NEW.trial_days || ' days')::interval; END IF;
    RETURN NEW;
  END; $$;
  CREATE TRIGGER trigger_set_trial_end BEFORE INSERT ON public.tenants FOR EACH ROW EXECUTE FUNCTION public.set_trial_end();`)
  await db.query(PRODUCTION_VOID) // ya aplicada en producción (trae su propio BEGIN/COMMIT)
  return snap()
}

let n = 0
const ok = name => { n++; console.log('  ✓', name) }
const S0 = await productionState()
const s0 = byName(S0)
assert.ok(s0['function:void_attention'], 'la función vigente existe')
assert.equal(s0['default:tenants.trial_days'].definition_md5, '14')
assert.ok(!s0['function:enforce_signup_hourly_cap'] && !s0['trigger:trg_signup_hourly_cap'])

// 1. Sin control de transacción propio en las migraciones pendientes.
for (const [k, sql] of Object.entries(M)) {
  assert.doesNotMatch(sql, /^\s*(BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION)\s*;/im, `${k}: sin BEGIN/COMMIT propios`)
}
ok('Las migraciones pendientes no traen BEGIN/COMMIT propios')

// 2. Reproducción del hallazgo: el COMMIT interno se lleva el cambio aunque el ensayo termine en ROLLBACK.
await db.query('BEGIN')
await db.query('BEGIN;\n' + M.void + '\nCOMMIT;')
await db.query('ROLLBACK')
assert.notDeepEqual(await snap(), S0, 'con COMMIT interno el ensayo deja la función nueva')
assert.deepEqual(await productionState(), S0)
ok('Reproducido: un archivo con COMMIT propio ensayado con ROLLBACK queda aplicado')

// 3. Ensayo de cada migración: efecto visible dentro de la transacción, nada después del ROLLBACK.
const effects = {
  void: s => assert.notEqual(s['function:void_attention'].definition_md5, s0['function:void_attention'].definition_md5),
  cap: s => assert.ok(s['function:enforce_signup_hourly_cap'] && s['trigger:trg_signup_hourly_cap']),
  trial: s => assert.equal(s['default:tenants.trial_days'].definition_md5, '15'),
}
for (const k of ['void', 'cap', 'trial']) {
  await db.query('BEGIN')
  await db.query(M[k])
  effects[k](byName(await snap()))
  await db.query('ROLLBACK')
  assert.deepEqual(await snap(), S0, `${k}: después del ROLLBACK la foto es idéntica`)
}
ok('Ensayo con BEGIN ... ROLLBACK de cada migración: efecto dentro, foto idéntica después')

// 4. Aplicación atómica: enviada como UNA consulta (SQL Editor de Supabase o
//    apply_migration), si una sentencia falla no queda nada aplicado.
await assert.rejects(db.query(M.void + '\nSELECT 1/0;'))
assert.deepEqual(await snap(), S0, 'una falla a mitad de camino no deja la función a medias')
ok('Aplicación definitiva en una sola consulta: atómica ante una falla')

// 5. Orden del procedimiento: anulación en centavos → (servidor nuevo) → tope → 15 días.
await db.query(M.void)
let s = byName(await snap())
effects.void(s)
assert.equal(s['function:void_attention'].acl, s0['function:void_attention'].acl, 'mismos permisos: solo service_role')
assert.match(s['function:void_attention'].acl, /service_role=X/)
assert.doesNotMatch(s['function:void_attention'].acl, /(^|[{,])(anon|authenticated)=|(^|[{,])=X/, 'ni anon, ni authenticated, ni PUBLIC')
await db.query(M.cap)
s = byName(await snap())
effects.cap(s)
assert.doesNotMatch(s['function:enforce_signup_hourly_cap'].acl, /(anon|authenticated)=|(^|[{,])=X/, 'el trigger no se expone como RPC')
await db.query(M.trial)
effects.trial(byName(await snap()))
await db.query(`insert into tenants (name, commission_rules, slug) values ('Nueva', '{}', 'nueva')`)
assert.equal((await db.query(`select trial_days from tenants where slug = 'nueva'`)).rows[0].trial_days, 15)
ok('Aplicación en orden: centavos (mismos permisos), tope (no expuesto), 15 días solo para altas nuevas')

// Reversión en orden inverso: la foto vuelve exactamente a la de producción.
await db.query(REVERT.trial)
await db.query(REVERT.cap)
await db.query(REVERT.void)
assert.deepEqual(await snap(), S0, 'reversión completa: foto idéntica a la inicial')
assert.equal((await db.query(`select trial_days from tenants where slug = 'nueva'`)).rows[0].trial_days, 15, 'el alta hecha con 15 días conserva su fecha')
ok('Reversión en orden inverso con scripts/release: foto idéntica, sin tocar datos')

await db.end()
console.log(`release rehearsal SQL: ${n} escenarios OK`)
