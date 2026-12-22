// R-6: acceso según fechas (src/utils/accessState.ts) con reloj y zona horaria fijos.
//   TZ=America/Argentina/Rio_Gallegos node scripts/test-access-state.mjs
import assert from 'node:assert/strict'
import { getAccessState } from '../src/utils/accessState.ts'

assert.equal(process.env.TZ, 'America/Argentina/Rio_Gallegos', 'correr con TZ=America/Argentina/Rio_Gallegos (zona del cliente)')
const MS_PER_DAY = 86_400_000
const ar = s => new Date(s + '-03:00') // hora de Argentina

// Copia literal de la regla anterior (master a81f602), para reproducir y comparar.
function oldAccessState(tenant, now) {
  const startOfDay = d => { const r = new Date(d); r.setHours(0, 0, 0, 0); return r }
  const none = { blocked: false, isSubscription: false, inGrace: false, graceDaysLeft: 0 }
  if (tenant.is_exempt_trial) return none
  const today = startOfDay(now)
  if (tenant.subscription_ends_at) {
    const subEnd = startOfDay(new Date(tenant.subscription_ends_at))
    const deadline = new Date(subEnd.getTime() + (tenant.grace_days ?? 5) * MS_PER_DAY)
    if (today > deadline) return { blocked: true, isSubscription: true, inGrace: false, graceDaysLeft: 0 }
    if (today > subEnd) return { blocked: false, isSubscription: true, inGrace: true, graceDaysLeft: Math.round((deadline.getTime() - today.getTime()) / MS_PER_DAY) }
    return none
  }
  if (tenant.trial_ends_at && startOfDay(new Date(tenant.trial_ends_at)) <= today) return { blocked: true, isSubscription: false, inGrace: false, graceDaysLeft: 0 }
  return none
}

let n = 0
const ok = name => { n++; console.log('  ✓', name) }

// Prueba de 15 días creada el 22/12/2026 09:00 AR → vence el 06/01/2027 09:00 AR.
const trial = { trial_ends_at: ar('2027-01-06T09:00:00').toISOString(), subscription_ends_at: null }

// 1. Reproducción de OpenAI: 06/01/2027 00:01 la regla anterior ya bloqueaba.
assert.equal(oldAccessState(trial, ar('2027-01-06T00:01:00')).blocked, true)
assert.equal(getAccessState(trial, ar('2027-01-06T00:01:00')).blocked, false)
ok('reproducido: la regla anterior cortaba al inicio del día; ahora sigue habilitada a las 00:01')

// 2. La prueba dura hasta el instante guardado, ni un minuto menos ni más.
for (const [at, blocked] of [['2027-01-05T23:59:00', false], ['2027-01-06T08:59:59', false], ['2027-01-06T09:00:00', true], ['2027-01-06T09:01:00', true], ['2027-01-07T00:00:00', true]]) {
  assert.equal(getAccessState(trial, ar(at)).blocked, blocked, at)
  assert.equal(getAccessState(trial, ar(at)).isSubscription, false)
}
ok('habilitada hasta las 08:59:59 del vencimiento y bloqueada desde las 09:00')

// 3. 15 días completos: 15 × 24 h desde el alta.
const created = ar('2026-12-22T09:00:00')
const fifteen = { trial_ends_at: new Date(created.getTime() + 15 * MS_PER_DAY).toISOString(), subscription_ends_at: null }
assert.equal(getAccessState(fifteen, new Date(created.getTime() + 15 * MS_PER_DAY - 1000)).blocked, false)
assert.equal(getAccessState(fifteen, new Date(created.getTime() + 15 * MS_PER_DAY)).blocked, true)
ok('una prueba de 15 días da 15 × 24 h de acceso')

// 4. Suscripción paga: misma regla que antes, hora por hora durante 20 días
//    (incluye el vencimiento de La Barbería, 06/01/2027 15:21 AR, y su gracia de 5 días).
const paid = [
  { subscription_ends_at: '2027-01-06T18:21:46Z', grace_days: 5, trial_ends_at: '2026-01-01T00:00:00Z' },
  { subscription_ends_at: '2027-01-06T02:59:00Z', grace_days: 0 },
  { subscription_ends_at: '2027-01-06T03:00:00Z' },
]
for (const t of paid) {
  for (let h = 0; h < 20 * 24; h++) {
    const now = new Date(ar('2027-01-01T00:30:00').getTime() + h * 3_600_000)
    assert.deepEqual(getAccessState(t, now), oldAccessState(t, now), `${t.subscription_ends_at} @ ${now.toISOString()}`)
  }
}
ok('suscripción paga y gracia: idéntico a la regla anterior en 1.440 horas de 3 casos')

// 5. Exenta: nunca bloquea.
assert.equal(getAccessState({ is_exempt_trial: true, trial_ends_at: '2020-01-01T00:00:00Z' }, new Date()).blocked, false)
ok('barbería exenta sin cambios')

console.log(`access state: ${n} escenarios OK`)
