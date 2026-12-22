// Reglas de pantalla del cierre automático (src/utils/autoClose.ts): hora válida y a qué
// jornada pertenece un turno abierto de madrugada. Con PGTEST_URL, comprueba además que
// la validación de la pantalla y la de la base coincidan en todas las medias horas
// y con el horario del local sin cargar.
import assert from 'node:assert/strict'
import { autoCloseTimeError, belongsToPreviousWorkday } from '../src/utils/autoClose.ts'

const ok = (o, c, t) => autoCloseTimeError(o, c, t) === null
assert.equal(ok('14:00', '22:00', '02:00'), true)
assert.equal(ok('14:00', '22:00:00', '22:00'), true, 'justo al cierre')
assert.equal(ok('14:00', '22:00', '21:59'), false)
assert.equal(ok('14:00', '22:00', '14:00'), false)
assert.equal(ok('20:00', '04:00', '02:00'), false, 'horario nocturno')
assert.equal(ok('20:00', '04:00', '05:00'), true)
assert.equal(ok('09:00', '09:00', '02:00'), false)
for (const bad of ['', '25:00', 'x']) assert.equal(ok('14:00', '22:00', bad), false)

const shop = { auto_close_enabled: true, auto_close_time: '02:00:00', opening_time: '14:00', timezone: 'America/Argentina/Rio_Gallegos' }
const at = s => new Date(`2026-12-${s}:00-03:00`)
const prev = (started, now, tenant = shop) => belongsToPreviousWorkday(at(started).toISOString(), at(now), tenant)
assert.equal(prev('22T00:15', '22T14:00'), true, 'abierto 00:15: es de la jornada anterior')
assert.equal(prev('22T00:15', '22T01:00'), false, 'todavía es la misma jornada')
assert.equal(prev('22T14:05', '22T20:00'), false, 'un turno por día, como siempre')
assert.equal(prev('22T02:30', '22T14:00'), false)
assert.equal(prev('22T00:15', '22T14:00', { ...shop, auto_close_enabled: false }), false, 'apagado: sin cambios')
assert.equal(prev('22T00:15', '22T14:00', {}), false)
assert.equal(prev('22T09:00', '22T23:30', { ...shop, opening_time: '09:00', auto_close_time: '23:00' }), false, 'cierre de noche no habilita un segundo turno')

let parity = ''
if (process.env.PGTEST_URL) {
  const { default: pg } = await import('pg')
  const { readFileSync } = await import('node:fs')
  const sql = readFileSync(new URL('../supabase/migrations/20261224100000_auto_close_shifts.sql', import.meta.url), 'utf8')
  // La expresión real de la migración, evaluada en Postgres.
  const expr = sql.match(/ELSIF (v_tenant\.opening_time IS NULL[\s\S]*?v_tenant\.opening_time = v_tenant\.closing_time[\s\S]*?) THEN\n\s+decision := 'blocked'; reason := 'invalid_schedule'/)[1]
    .replaceAll('v_tenant.opening_time', 'o').replaceAll('v_tenant.closing_time', 'c').replaceAll('v_time', 't')
  const c = new pg.Client({ connectionString: process.env.PGTEST_URL })
  await c.connect()
  const { rows } = await c.query(`with h as (select ('00:00'::time + n * interval '30 minutes')::time v from generate_series(0, 47) n), hn as (select v from h union all select null)
    select o::text, c::text, t::text, (${expr}) as invalid from (select a.v o, b.v c, d.v t from hn a, hn b, h d) x`)
  await c.end()
  for (const r of rows) assert.equal(ok(r.o ?? '', r.c ?? '', r.t), r.invalid === false, JSON.stringify(r))
  parity = `; ${rows.length} combinaciones iguales en pantalla y base`
}
console.log('auto close rules OK' + parity)
