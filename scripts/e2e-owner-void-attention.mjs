// E2E: the owner voids a wrongly registered attention from Historial (day view).
// Real build, Supabase and /api intercepted, phone viewport.
//   node scripts/e2e-owner-void-attention.mjs dist-e2e
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join, extname, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const DIST = resolve(process.argv[2] || 'dist-e2e')
assert.ok(existsSync(join(DIST, 'index.html')), `Missing build at ${DIST}`)
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' }
const TENANT = { id: 't1', name: 'Barbería E2E', is_active: true, is_exempt_trial: true, commission_rules: { resets_daily: true, rules: [] } }
const OWNER = { id: 'owner-1', user_id: 'user-owner', tenant_id: 't1', role: 'owner', display_name: 'Gus', works_as_barber: false, is_active: true, earning_mode: 'tenant_rules' }
const DAY = '2026-12-05'
const log = (appt, hhmm, extra) => ({
  id: `log-${appt}`, tenant_id: 't1', barber_id: 'b1', service_id: 's1', appointment_id: appt, shift_id: 'sh1', status: 'completed',
  started_at: `${DAY}T${hhmm}:00-03:00`, created_at: `${DAY}T${hhmm}:00-03:00`, payment_method: 'efectivo',
  price_charged: 20000, barber_earning: 10000, owner_earning: 10000, tip_amount: 0, others_amount: 0, service_number_today: 1,
  profiles: { display_name: 'Pollo' }, ...extra,
})
const A2 = 'a0000000-0000-4000-8000-000000000002'
const A3 = 'a0000000-0000-4000-8000-000000000003'
const LOGS = [
  log('a0000000-0000-4000-8000-000000000001', '15:55'),
  log(A2, '15:55', { price_charged: 25000, barber_earning: 23000, owner_earning: 17000, tip_amount: 10500, others_amount: 4500 }),
  log(A3, '15:56', { price_charged: 25000, barber_earning: 23000, owner_earning: 17000, tip_amount: 10500, others_amount: 4500 }),
]

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' })

async function open({ apiStatus = 200 } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, baseURL: 'http://app.test' })
  const now = Math.floor(Date.now() / 1000)
  const user = { id: 'user-owner', aud: 'authenticated', role: 'authenticated', email: 'gus@e2e.test', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() }
  const session = { access_token: 'e2e.' + Buffer.from(JSON.stringify({ sub: 'user-owner', exp: now + 3000 })).toString('base64url') + '.sig', token_type: 'bearer', expires_in: 3000, expires_at: now + 3000, refresh_token: 'r', user }
  await context.addInitScript(s => localStorage.setItem('barberos-auth-token', s), JSON.stringify(session))
  const state = { logs: [...LOGS], calls: [] }
  await context.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.host === 'app.test' && url.pathname === '/api/void-attention') {
      const body = JSON.parse(req.postData() || '{}')
      state.calls.push({ body, auth: req.headers().authorization })
      if (apiStatus !== 200) return route.fulfill({ status: apiStatus, json: { error: 'La atención no existe o ya fue anulada' } })
      state.logs = state.logs.filter(l => l.appointment_id !== body.appointment_id)
      return route.fulfill({ json: { success: true, recalculated_appointments: 0 } })
    }
    if (url.host === 'app.test') {
      let file = join(DIST, url.pathname)
      if (!extname(url.pathname) || !existsSync(file)) file = join(DIST, 'index.html')
      return route.fulfill({ body: readFileSync(file), headers: { 'content-type': MIME[extname(file)] || 'application/octet-stream' } })
    }
    if (url.host !== 'e2e.supabase.test') return route.fulfill({ status: 204, body: '' })
    if (url.pathname.startsWith('/auth/')) return route.fulfill({ json: user })
    const table = url.pathname.slice('/rest/v1/'.length)
    let rows = { tenants: [TENANT], profiles: [OWNER] }[table] || []
    if (table === 'service_logs') rows = state.logs
    if (req.method() === 'HEAD') return route.fulfill({ status: 200, headers: { 'content-range': `*/${rows.length}` }, body: '' })
    if ((req.headers().accept || '').includes('vnd.pgrst.object')) return rows.length ? route.fulfill({ json: rows[0] }) : route.fulfill({ status: 406, json: {} })
    return route.fulfill({ json: rows })
  })
  const page = await context.newPage()
  await page.goto('/owner/history')
  // Historial → Personalizado → same day in "Desde" and "Hasta" = day view.
  await page.getByRole('button', { name: 'Personalizado' }).tap()
  const dates = page.locator('input[type="date"]')
  await dates.nth(0).fill(DAY)
  await dates.nth(1).fill(DAY)
  await page.getByText('Pollo', { exact: true }).first().tap()
  return { page, state, close: () => context.close() }
}

let failures = 0
async function scenario(name, opts, fn) {
  const ctx = await open(opts)
  try { await fn(ctx); console.log(`  ✓ ${name}`) } catch (err) { failures++; console.error(`  ✗ ${name}\n    ${err.message}`) } finally { await ctx.close() }
}

const voidButtons = page => page.getByRole('button', { name: /^Anular cliente/ })

await scenario('El dueño anula la atención repetida: confirma, la manda al servidor y desaparece del día', {}, async ({ page, state }) => {
  assert.equal(await voidButtons(page).count(), 3)
  await page.getByRole('button', { name: 'Anular cliente #3 de Pollo de las 15:56' }).tap()
  const modal = page.getByTestId('void-attention-modal')
  await modal.waitFor()
  const text = await modal.innerText()
  assert.match(text, /Pollo · Cliente #3 · 15:56/)
  assert.match(text, /\$40\.000/) // 25.000 + 10.500 propina + 4.500 productos
  await page.getByTestId('void-reason').fill('La cargó dos veces')
  await page.getByTestId('void-confirm').tap()
  await page.getByTestId('void-notice').waitFor({ timeout: 10000 })
  assert.deepEqual(state.calls.map(c => c.body), [{ appointment_id: A3, reason: 'La cargó dos veces' }])
  assert.match(state.calls[0].auth, /^Bearer /)
  assert.equal(await modal.count(), 0)
  await page.getByText('Pollo', { exact: true }).first().tap()
  await page.waitForFunction(() => document.querySelectorAll('button[aria-label^="Anular cliente"]').length === 2)
})

await scenario('Cancelar no anula nada', {}, async ({ page, state }) => {
  await voidButtons(page).first().tap()
  await page.getByRole('button', { name: 'Cancelar' }).tap()
  await page.getByTestId('void-attention-modal').waitFor({ state: 'detached' })
  assert.equal(state.calls.length, 0)
  assert.equal(await voidButtons(page).count(), 3)
})

await scenario('Si el servidor rechaza, muestra el error y la atención sigue', { apiStatus: 404 }, async ({ page, state }) => {
  await voidButtons(page).first().tap()
  await page.getByTestId('void-confirm').tap()
  await page.getByText('La atención no existe o ya fue anulada').waitFor({ timeout: 5000 })
  assert.equal(state.calls.length, 1)
  assert.equal(await page.getByTestId('void-attention-modal').count(), 1, 'modal stays open')
  assert.equal(await page.getByTestId('void-notice').count(), 0)
})

await scenario('El modal queda por encima de la barra inferior (iPhone)', {}, async ({ page }) => {
  await voidButtons(page).first().tap()
  const confirm = page.getByTestId('void-confirm')
  await confirm.waitFor()
  const box = await confirm.boundingBox()
  const topEl = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-testid]')?.getAttribute('data-testid'), [box.x + box.width / 2, box.y + box.height / 2])
  assert.equal(topEl, 'void-confirm')
})

await browser.close()
if (failures) { console.error(`E2E owner void attention: ${failures} failure(s)`); process.exit(1) }
console.log('E2E owner void attention: all scenarios passed')
