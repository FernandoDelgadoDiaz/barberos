// E2E del cobro: dueño con la prueba vencida → paga → vuelve de Mercado Pago → panel desbloqueado.
// Todo interceptado: ni Supabase ni Mercado Pago reales.
//   node scripts/e2e-payment.mjs dist-e2e
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join, extname, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const DIST = resolve(process.argv[2] || 'dist-e2e')
assert.ok(existsSync(join(DIST, 'index.html')), `Missing build at ${DIST}`)
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' }
const day = n => new Date(Date.now() + n * 86_400_000).toISOString()
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' })

/** confirmAnswers: respuestas sucesivas de /api/confirm-payment; la última se repite. */
async function open({ confirmAnswers = [], withSession = true }) {
  const state = { paid: false, confirmCalls: [], payClicks: 0 }
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, baseURL: 'http://app.test' })
  const user = { id: 'user-1', aud: 'authenticated', role: 'authenticated', email: 'o@e2e.test', app_metadata: {}, user_metadata: {}, created_at: day(-20) }
  if (withSession) {
    const exp = Math.floor(Date.now() / 1000) + 3000
    const session = { access_token: 'e2e.' + Buffer.from(JSON.stringify({ sub: 'user-1', exp })).toString('base64url') + '.sig', token_type: 'bearer', expires_in: 3000, expires_at: exp, refresh_token: 'r', user }
    await context.addInitScript(s => localStorage.setItem('barberos-auth-token', s), JSON.stringify(session))
  }
  await context.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.host === 'mp.test') return route.fulfill({ contentType: 'text/html', body: '<h1>Checkout simulado</h1>' })
    if (url.pathname === '/api/create-payment') { state.payClicks++; return route.fulfill({ json: { init_point: 'https://mp.test/pagar', price: 30000 } }) }
    if (url.pathname === '/api/confirm-payment') {
      const answer = confirmAnswers[Math.min(state.confirmCalls.length, confirmAnswers.length - 1)]
      state.confirmCalls.push({ body: req.postDataJSON(), auth: req.headers().authorization })
      if (answer.json?.active) state.paid = true
      return route.fulfill(answer)
    }
    if (url.host === 'app.test' && !url.pathname.startsWith('/sb/')) {
      let file = join(DIST, url.pathname)
      if (!extname(url.pathname) || !existsSync(file)) file = join(DIST, 'index.html')
      return route.fulfill({ body: readFileSync(file), headers: { 'content-type': MIME[extname(file)] || 'application/octet-stream' } })
    }
    if (url.host !== 'e2e.supabase.test') return route.fulfill({ status: 204, body: '' })
    if (url.pathname.startsWith('/auth/')) return route.fulfill({ json: user })
    const tenant = { id: 't1', name: 'Barbería E2E', is_active: true, is_exempt_trial: false, trial_ends_at: day(-1), subscription_ends_at: state.paid ? day(30) : null, grace_days: 5, commission_rules: { resets_daily: true, rules: [] }, onboarding_completed_at: day(-10) }
    const rows = { profiles: [{ id: 'owner-1', user_id: 'user-1', tenant_id: 't1', role: 'owner', display_name: 'Martín', works_as_barber: false, is_active: true, earning_mode: 'owner_100' }], tenants: [tenant] }[url.pathname.slice('/rest/v1/'.length)] || []
    if (req.method() === 'HEAD') return route.fulfill({ status: 200, headers: { 'content-range': `*/${rows.length}` }, body: '' })
    if ((req.headers().accept || '').includes('vnd.pgrst.object')) return rows.length ? route.fulfill({ json: rows[0] }) : route.fulfill({ status: 406, json: {} })
    return route.fulfill({ json: rows })
  })
  return { page: await context.newPage(), state, close: () => context.close() }
}

let failures = 0
async function scenario(name, opts, fn) {
  const ctx = await open(opts)
  try { await fn(ctx.page, ctx.state); console.log(`  ✓ ${name}`) } catch (err) { failures++; console.error(`  ✗ ${name}\n    ${err.message}`) } finally { await ctx.close() }
}
const paywall = page => page.getByText('Tu prueba finalizó')
const pending = { json: { active: false } }

await Promise.all([
  scenario('prueba vencida → paga → el pago tarda en figurar → confirma → panel desbloqueado', { confirmAnswers: [{ status: 503, json: {} }, pending, { json: { active: true } }] }, async (page, state) => {
    await page.goto('/owner')
    await paywall(page).waitFor()
    await page.getByRole('button', { name: /Pagar suscripción.*30\.000/ }).tap()
    await page.getByText('Checkout simulado').waitFor()
    await page.goto('/pago/exito?collection_id=123&payment_id=123&status=approved&external_reference=t1')
    await page.getByText('Confirmando tu pago…').waitFor()
    assert.equal(await page.getByText('Tu cuenta está activa').count(), 0, 'no promete antes de comprobar')
    await page.getByText('Tu cuenta está activa').waitFor({ timeout: 12000 })
    assert.deepEqual(state.confirmCalls.map(c => c.body), Array(3).fill({ payment_id: '123' }))
    assert.match(state.confirmCalls[0].auth, /^Bearer e2e\./)
    await page.getByRole('link', { name: 'Volver al panel' }).tap()
    await page.getByText('Barbería E2E').first().waitFor()
    assert.equal(await paywall(page).count(), 0, 'sigue bloqueado')
  }),
  scenario('no se pudo confirmar: pide no volver a pagar y ofrece ayuda', { confirmAnswers: [pending] }, async page => {
    await page.goto('/pago/exito?payment_id=9')
    await page.getByText('No vuelvas a pagar').waitFor({ timeout: 20000 })
    await page.getByRole('link', { name: 'Contactar por WhatsApp' }).waitFor()
    assert.equal(await page.getByText('Tu cuenta está activa').count(), 0)
  }),
  scenario('sin número de pago o sin sesión: nunca dice que está activa', { withSession: false, confirmAnswers: [{ status: 401, json: {} }] }, async page => {
    await page.goto('/pago/exito')
    await page.getByText('No vuelvas a pagar').waitFor()
    assert.equal(await page.getByText('Tu cuenta está activa').count(), 0)
  }),
  scenario('pendiente y error conservan su mensaje', {}, async (page, state) => {
    await page.goto('/pago/pendiente?payment_id=9'); await page.getByText('Pago pendiente de confirmación').waitFor()
    await page.goto('/pago/error'); await page.getByRole('link', { name: 'Reintentar pago' }).waitFor()
    assert.equal(state.confirmCalls.length, 0)
  }),
])
await browser.close()
if (failures) { console.error(`e2e-payment: ${failures} escenario(s) fallaron`); process.exit(1) }
console.log('e2e-payment: 4 escenarios OK')
