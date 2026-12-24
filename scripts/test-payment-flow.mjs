// Circuito de cobro con las funciones REALES (create-payment, mp-webhook, confirm-payment),
// Supabase en memoria y Mercado Pago simulado. Sin red ni datos reales.
//   node --import ./scripts/support/supabase-memory-loader.mjs scripts/test-payment-flow.mjs
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'

const SECRET = 'secreto-de-prueba'
Object.assign(process.env, {
  SUPABASE_URL: 'http://memory.local', SUPABASE_SERVICE_ROLE_KEY: 'service-role-test',
  MP_ACCESS_TOKEN: 'token-de-prueba', MP_WEBHOOK_SECRET: SECRET, MP_PRICE_ARS: '30000', URL: 'https://app.test',
})
const { db, resetDb } = await import('./support/supabase-memory.mjs')
const { handler: create } = await import('../netlify/functions/create-payment.ts')
const { handler: webhook } = await import('../netlify/functions/mp-webhook.ts')
const { handler: confirm } = await import('../netlify/functions/confirm-payment.ts')
console.error = () => {}
const log = console.log; console.log = () => {}

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const mp = { payments: {}, status: 200, preference: null }
globalThis.fetch = async (url, init = {}) => {
  assert.equal(init.headers.Authorization, 'Bearer token-de-prueba')
  if (String(url).endsWith('/checkout/preferences')) {
    mp.preference = JSON.parse(init.body)
    return Response.json({ id: 'pref-1', init_point: 'https://mp.test/pagar' })
  }
  if (mp.status !== 200) return new Response('caído', { status: mp.status })
  const payment = mp.payments[String(url).split('/v1/payments/')[1]]
  return payment ? Response.json(payment) : new Response('{}', { status: 404 })
}
const pay = (id, over = {}) => { mp.payments[id] = { id: Number(id), status: 'approved', external_reference: A, transaction_amount: 30000, currency_id: 'ARS', date_approved: new Date().toISOString(), ...over } }
const day = n => new Date(Date.now() + n * 86_400_000).toISOString()
const addMonth = iso => { const d = new Date(iso), day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate())); return d.toISOString() }
const tenant = (id = A) => db.tables.tenants.find(t => t.id === id)
const payments = () => db.tables.subscription_payments
const close = (iso, expected) => assert.ok(Math.abs(new Date(iso) - new Date(expected)) < 5000, `${iso} ≠ ${expected}`)

function reset(endsAt = null) {
  resetDb({
    users: { dueno: { id: 'u-a' }, dueno_b: { id: 'u-b' }, barbero: { id: 'u-c' } },
    tables: {
      tenants: [A, B].map(id => ({ id, name: 'Barbería', subscription_status: 'trial', subscription_ends_at: id === A ? endsAt : null, last_payment_id: null })),
      profiles: [{ user_id: 'u-a', role: 'owner', tenant_id: A }, { user_id: 'u-b', role: 'owner', tenant_id: B }, { user_id: 'u-c', role: 'barber', tenant_id: A }],
      subscription_payments: [],
    },
  })
  db.unique = { subscription_payments: 'mp_payment_id' }
  mp.payments = {}; mp.status = 200; mp.preference = null
}
const notify = (id, { secret = SECRET } = {}) => {
  const v1 = createHmac('sha256', secret).update(`id:${id};request-id:req-1;ts:1700000000;`).digest('hex')
  return webhook({
    httpMethod: 'POST', headers: { 'x-signature': `ts=1700000000,v1=${v1}`, 'x-request-id': 'req-1' },
    queryStringParameters: { source_news: 'webhooks', type: 'payment', 'data.id': id }, body: JSON.stringify({ type: 'payment', data: { id } }),
  }).then(r => r.statusCode)
}
const back = async (payment_id, token = 'dueno') => {
  const r = await confirm({ httpMethod: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify({ payment_id }) })
  return [r.statusCode, JSON.parse(r.body)]
}
const link = (token = 'dueno') => create({ httpMethod: 'POST', headers: { authorization: `Bearer ${token}` } })

let count = 0
const test = async (name, fn) => { reset(); await fn(); count++; log(`ok - ${name}`) }

await test('el enlace cobra $30.000, a nombre de la barbería del dueño, y pide solo avisos firmados', async () => {
  assert.equal((await link()).statusCode, 200)
  assert.equal(mp.preference.items[0].unit_price, 30000)
  assert.equal(mp.preference.external_reference, A)
  assert.equal(mp.preference.notification_url, 'https://app.test/api/mp-webhook?source_news=webhooks')
  assert.equal(mp.preference.back_urls.success, 'https://app.test/pago/exito')
  assert.equal((await link('barbero')).statusCode, 403)
})
await test('un precio mal escrito no genera ningún cobro', async () => {
  for (const bad of ['30.000', '30', '0', '', '$30000', '30,000']) {
    process.env.MP_PRICE_ARS = bad
    assert.equal((await link()).statusCode, 500, bad)
    assert.equal(mp.preference, null, bad)
  }
  process.env.MP_PRICE_ARS = '30000'
})
await test('primer pago: activa un mes desde hoy; repetir el aviso no suma otro', async () => {
  pay('1')
  assert.equal(await notify('1'), 200)
  close(tenant().subscription_ends_at, addMonth(day(0)))
  assert.equal(tenant().subscription_status, 'active')
  const end = tenant().subscription_ends_at
  assert.equal(await notify('1'), 200)
  assert.deepEqual(await back('1'), [200, { active: true, subscription_ends_at: end }])
  assert.equal(tenant().subscription_ends_at, end)
  assert.equal(payments().length, 1)
})
await test('pagar antes de vencer conserva los días que quedaban; pagar tarde arranca hoy', async () => {
  reset(day(6)); pay('1'); await notify('1'); close(tenant().subscription_ends_at, addMonth(day(6)))
  reset(day(-20)); pay('1'); await notify('1'); close(tenant().subscription_ends_at, addMonth(day(0)))
})
await test('el aviso repetido de un pago viejo no le quita meses al cliente', async () => {
  pay('1'); await notify('1')
  Object.assign(tenant(), { subscription_ends_at: day(63), last_payment_id: 'manual-x' })
  const end = tenant().subscription_ends_at
  assert.equal(await notify('1'), 200)
  assert.equal(tenant().subscription_ends_at, end)
  assert.equal(tenant().last_payment_id, 'manual-x')
})
await test('dos pagos a la vez: cada uno suma su mes', async () => {
  reset(day(2)); pay('2')
  const other = addMonth(day(2))
  db.beforeUpdate = () => { tenant().subscription_ends_at = other }
  assert.equal(await notify('2'), 500, 'pide reintento')
  assert.equal(tenant().subscription_ends_at, other)
  assert.equal(payments().length, 0)
  assert.equal(await notify('2'), 200)
  close(tenant().subscription_ends_at, addMonth(other))
})
await test('base o Mercado Pago caídos: se pide reintento y el pago no se pierde', async () => {
  pay('3')
  for (const key of ['failSelectOn', 'failUpdateOn']) {
    db[key] = 'tenants'; assert.equal(await notify('3'), 500, key); db[key] = null
    assert.equal(payments().length, 0, key)
  }
  db.failInsertOn = 'subscription_payments'; assert.equal(await notify('3'), 500); db.failInsertOn = null
  mp.status = 503; assert.equal(await notify('3'), 500); assert.equal((await back('3'))[0], 503); mp.status = 200
  assert.equal(await notify('3'), 200)
  close(tenant().subscription_ends_at, addMonth(day(0)))
})
await test('si se registró el pago pero no se extendió, el reintento lo completa', async () => {
  pay('4'); db.failUpdateOn = 'tenants'; db.failDeleteOn = 'subscription_payments'
  assert.equal(await notify('4'), 500)
  assert.equal(payments().length, 1); assert.equal(tenant().subscription_ends_at, null)
  db.failUpdateOn = db.failDeleteOn = null
  assert.equal(await notify('4'), 200)
  assert.equal(tenant().subscription_ends_at, payments()[0].period_end)
  assert.equal(payments().length, 1)
})
await test('pendiente no activa; al aprobarse sí', async () => {
  pay('5', { status: 'pending' })
  assert.equal(await notify('5'), 200)
  assert.deepEqual(await back('5'), [200, { active: false }])
  assert.equal(payments().length, 0)
  pay('5'); await notify('5')
  assert.equal(tenant().subscription_status, 'active')
})
await test('clave de firma equivocada: el aviso rebota, pero volver del pago activa igual', async () => {
  pay('6')
  assert.equal(await notify('6', { secret: 'otra' }), 401)
  assert.equal(tenant().subscription_ends_at, null)
  assert.equal((await back('6'))[1].active, true)
  close(tenant().subscription_ends_at, addMonth(day(0)))
})
await test('nadie usa el pago de otra barbería, ni confirma sin ser el dueño', async () => {
  pay('7')
  assert.equal((await back('7', 'dueno_b'))[0], 404)
  assert.equal(tenant(B).subscription_ends_at, null)
  assert.equal((await back('7', 'barbero'))[0], 403)
  assert.equal((await back('7', null))[0], 401)
  assert.equal((await back('7', 'falso'))[0], 401)
  for (const bad of ['../users', '', 7, null, undefined, '1'.repeat(21)]) assert.equal((await back(bad))[0], 400)
  assert.equal(payments().length, 0)
})
await test('pago inexistente o de una barbería borrada: no reintenta ni guarda nada', async () => {
  assert.equal(await notify('99'), 200)
  pay('8', { external_reference: '33333333-3333-4333-8333-333333333333' })
  assert.equal(await notify('8'), 200)
  pay('9', { external_reference: null })
  assert.equal(await notify('9'), 200)
  assert.equal(payments().length, 0)
})
log(`payment-flow: ${count} pruebas OK`)
