// Behavioural tests of the REAL netlify/functions/void-attention.ts handler against
// an in-memory Supabase. The database logic itself is covered by
// scripts/test-void-attention-sql.mjs against a real Postgres.
// Run: node --import ./scripts/support/supabase-memory-loader.mjs scripts/test-void-attention-handler.mjs
import assert from 'node:assert/strict'

process.env.SUPABASE_URL = 'http://memory.local'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
const { db, resetDb } = await import('./support/supabase-memory.mjs')
const { handler } = await import('../netlify/functions/void-attention.ts')

const TENANT = '11111111-1111-4111-8111-111111111111'
const APPT = 'a0000000-0000-4000-8000-000000000003'
const OWNER = 'b0000000-0000-4000-8000-000000000002'
const seed = {
  users: { 'tok-owner': { id: 'user-owner' }, 'tok-barber': { id: 'user-barber' } },
  tables: {
    profiles: [
      { id: OWNER, user_id: 'user-owner', tenant_id: TENANT, role: 'owner' },
      { id: 'b0000000-0000-4000-8000-000000000001', user_id: 'user-barber', tenant_id: TENANT, role: 'barber' },
    ],
  },
}

async function post(body, token = 'tok-owner', method = 'POST') {
  const res = await handler({ httpMethod: method, body: typeof body === 'string' ? body : JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {} })
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null }
}

let n = 0
async function t(name, fn) { resetDb(seed); await fn(); n++; console.log(`  ✓ ${name}`) }

await t('El dueño anula: llama a void_attention con su perfil y el motivo', async () => {
  db.rpcResult = { data: { voided_appointment_id: APPT, recalculated_appointments: 2, barber_name: 'Pollo' }, error: null }
  const r = await post({ appointment_id: APPT, reason: '  Cargada dos veces  ' })
  assert.equal(r.status, 200)
  assert.equal(r.body.recalculated_appointments, 2)
  assert.deepEqual(db.rpcCalls, [{ fn: 'void_attention', args: { p_appointment_id: APPT, p_owner_profile_id: OWNER, p_reason: 'Cargada dos veces' } }])
})
await t('Sin motivo: manda null', async () => {
  await post({ appointment_id: APPT })
  assert.equal(db.rpcCalls[0].args.p_reason, null)
})
await t('El motivo se corta en 200 caracteres', async () => {
  await post({ appointment_id: APPT, reason: 'x'.repeat(500) })
  assert.equal(db.rpcCalls[0].args.p_reason.length, 200)
})
await t('Un barbero no puede anular: 403 y no llega a la base', async () => {
  const r = await post({ appointment_id: APPT }, 'tok-barber')
  assert.equal(r.status, 403)
  assert.equal(db.rpcCalls.length, 0)
})
await t('Sin sesión o token falso: 401', async () => {
  assert.equal((await post({ appointment_id: APPT }, null)).status, 401)
  assert.equal((await post({ appointment_id: APPT }, 'tok-falso')).status, 401)
  assert.equal(db.rpcCalls.length, 0)
})
await t('Atención de otra barbería o inexistente: 404 con el mismo mensaje', async () => {
  for (const message of ['forbidden', 'appointment_not_found']) {
    db.rpcResult = { data: null, error: { message } }
    const r = await post({ appointment_id: APPT })
    assert.equal(r.status, 404)
    assert.match(r.body.error, /no existe o ya fue anulada/)
  }
})
await t('Error inesperado de la base: 500 genérico', async () => {
  db.rpcResult = { data: null, error: { message: 'deadlock detected' } }
  assert.equal((await post({ appointment_id: APPT })).status, 500)
})
await t('appointment_id inválido, motivo no texto o JSON roto: 400', async () => {
  assert.equal((await post({ appointment_id: 'x' })).status, 400)
  assert.equal((await post({ appointment_id: APPT, reason: 5 })).status, 400)
  assert.equal((await post('{roto')).status, 400)
  assert.equal(db.rpcCalls.length, 0)
})
await t('Solo acepta POST', async () => {
  assert.equal((await post({}, 'tok-owner', 'GET')).status, 405)
  assert.equal((await post({}, 'tok-owner', 'OPTIONS')).status, 200)
})
console.log(`void-attention handler: ${n} escenarios OK`)
