// E2E del cierre de turnos: la app del barbero al volver de segundo plano, los totales
// después de cerrar el día, y la configuración y los avisos del dueño.
// Build real en Chromium, con Supabase y las Functions interceptadas.
//   node scripts/e2e-shift-close.mjs dist-e2e        (SHOTS=carpeta guarda capturas)
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join, extname, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const DIST = resolve(process.argv[2] || 'dist-e2e')
assert.ok(existsSync(join(DIST, 'index.html')), `Missing build at ${DIST}`)
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' }
const AUTO = { auto_close_enabled: false, auto_close_time: '02:00:00', auto_close_idle_minutes: 90, timezone: 'America/Argentina/Buenos_Aires' }
const TENANT = { id: 't1', name: 'Barbería E2E', is_active: true, is_exempt_trial: true, opening_time: '14:00', closing_time: '22:00', commission_rules: { resets_daily: true, rules: [{ from_service: 1, to_service: null, barber_pct: 50, owner_pct: 50 }] }, ...AUTO }
const BARBER = { id: 'b1', user_id: 'u', tenant_id: 't1', role: 'barber', display_name: 'Nico', works_as_barber: false, is_active: true, earning_mode: 'tenant_rules' }
const OWNER = { ...BARBER, id: 'o1', role: 'owner', display_name: 'Gus' }
const HOUR = 3600000
const ago = h => new Date(Date.now() - h * HOUR).toISOString()
const shift = extra => ({ id: 'sh1', tenant_id: 't1', barber_id: 'b1', status: 'open', started_at: ago(20), created_at: ago(20), closed_at: null, paused_at: null, close_source: null, total_services: 0, total_revenue: 0, barber_earnings: 0, owner_earnings: 0, ...extra })
const autoClosed = { status: 'closed', closed_at: ago(1), close_source: 'auto', total_services: 4, total_revenue: 83000, barber_earnings: 51500, owner_earnings: 31500 }
const line = (i, price, barber, status = 'completed') => ({ id: 'l' + i, tenant_id: 't1', barber_id: 'b1', service_id: 's1', appointment_id: 'a' + i, shift_id: 'sh1', status, started_at: new Date().toISOString(), created_at: new Date().toISOString(), payment_method: 'efectivo', price_charged: price, barber_earning: barber, owner_earning: price - barber, tip_amount: 0, others_amount: 0, service_number_today: i })
const CASE83 = [[21000, 10500], [21000, 10500], [21000, 10500], [20000, 20000]]

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' })

/** state.tables es la "base": los filtros eq/in/gte de PostgREST se aplican de verdad. */
async function open(path, profile, tables, { functions = {}, width = 390, height = 844 } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: width < 700, hasTouch: true, baseURL: 'http://app.test' })
  const now = Math.floor(Date.now() / 1000)
  const user = { id: 'u', aud: 'authenticated', role: 'authenticated', email: 'x@e2e.test', app_metadata: {}, user_metadata: {}, created_at: ago(1) }
  const session = { access_token: 'e2e.' + Buffer.from(JSON.stringify({ sub: 'u', exp: now + 400000 })).toString('base64url') + '.sig', token_type: 'bearer', expires_in: 400000, expires_at: now + 400000, refresh_token: 'r', user }
  await context.addInitScript(s => localStorage.setItem('barberos-auth-token', s), JSON.stringify(session))
  const state = { tables: { tenants: [structuredClone(TENANT)], profiles: [profile], services_catalog: [{ id: 's1', tenant_id: 't1', name: 'Corte', base_price: 20000, category: 'servicio', is_active: true }], shifts: [], service_logs: [], ...structuredClone(tables) }, calls: [], updates: [], delayShifts: 0, fail: new Set() }
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url())
    if (url.host === 'app.test') {
      const fn = url.pathname.match(/^\/(?:api|\.netlify\/functions)\/([a-z-]+)$/)?.[1]
      if (fn) { state.calls.push([fn, req.postDataJSON()]); return route.fulfill(functions[fn] ? functions[fn](state) : { status: 404, json: {} }) }
      let file = join(DIST, url.pathname)
      if (!extname(url.pathname) || !existsSync(file)) file = join(DIST, 'index.html')
      return route.fulfill({ body: readFileSync(file), headers: { 'content-type': MIME[extname(file)] || 'application/octet-stream' } })
    }
    if (url.pathname.startsWith('/auth/')) return route.fulfill({ json: user })
    if (!url.pathname.startsWith('/rest/v1/')) return route.fulfill({ status: 204, body: '' })
    const table = url.pathname.slice('/rest/v1/'.length)
    if (state.fail.has(table)) return route.fulfill({ status: 404, json: { code: 'PGRST205', message: 'missing table' } })
    if (table === 'shifts' && state.delayShifts) await new Promise(r => setTimeout(r, state.delayShifts))
    if (req.method() === 'PATCH') { state.updates.push([table, req.postDataJSON()]); Object.assign(state.tables[table][0], req.postDataJSON()); return route.fulfill({ json: state.tables[table][0] }) }
    let rows = (state.tables[table] || []).filter(r => [...url.searchParams].every(([k, v]) => {
      if (v.startsWith('eq.')) return String(r[k]) === v.slice(3)
      if (v.startsWith('gte.')) return Date.parse(r[k]) >= Date.parse(v.slice(4))
      if (v.startsWith('in.(')) return v.slice(4, -1).split(',').map(x => x.replace(/"/g, '')).includes(String(r[k]))
      return true
    }))
    if (req.method() === 'HEAD') return route.fulfill({ status: 200, headers: { 'content-range': `*/${rows.length}` }, body: '' })
    if (url.searchParams.get('limit')) rows = rows.slice(0, Number(url.searchParams.get('limit')))
    if ((req.headers().accept || '').includes('vnd.pgrst.object')) return rows.length ? route.fulfill({ json: rows[0] }) : route.fulfill({ status: 406, json: { code: 'PGRST116' } })
    return route.fulfill({ json: rows })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(path)
  return { page, state, errors, close: () => context.close() }
}
const comeBack = page => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
const shot = async (page, name, opts) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png'), ...opts }) }
const noOverflow = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

let passed = 0
async function t(name, args, fn) {
  const s = await open(...args)
  try { await fn(s); assert.deepEqual(s.errors, []); passed++; console.log('  ✓', name) } catch (e) { console.log('  ✗', name); await shot(s.page, 'falla'); throw e } finally { await s.close() }
}
const register = page => page.getByRole('button', { name: 'Registrar cliente' })

await t('App en segundo plano: al volver comprueba el turno antes de vender y avisa que se cerró solo', ['/barber/dashboard', BARBER, { shifts: [shift()] }], async ({ page, state }) => {
  await register(page).waitFor()
  Object.assign(state.tables.shifts[0], autoClosed)
  state.delayShifts = 600
  await comeBack(page)
  const checking = page.getByRole('button', { name: 'Comprobando tu turno...' })
  await checking.waitFor()
  assert.equal(await checking.isDisabled(), true, 'no se puede vender mientras se comprueba')
  await page.getByRole('button', { name: 'Iniciar turno' }).waitFor()
  const notice = await page.getByTestId('shift-notice').innerText()
  assert.match(notice, /se cerró mientras no usabas la app/)
  assert.match(notice, /se cerró automáticamente: 4 servicios y \$51\.500 para vos/)
  assert.equal(await register(page).isDisabled(), true)
  await shot(page, 'barbero-turno-cerrado-solo')
})

await t('Con el turno todavía abierto, volver a la app no interrumpe ni borra lo que se estaba cargando', ['/barber/dashboard', BARBER, { shifts: [shift()] }], async ({ page }) => {
  await register(page).tap()
  await page.getByTestId('barber-service-option').first().tap()
  await page.waitForTimeout(50)
  await comeBack(page)
  await page.waitForTimeout(400)
  assert.equal(await page.getByTestId('barber-wizard').count(), 1)
  assert.equal(await page.getByTestId('barber-services-next').isEnabled(), true)
  assert.equal(await page.getByTestId('shift-notice').count(), 0)
})

await t('Venta rechazada por turno cerrado: lo dice claro, no la da por guardada y deja iniciar otro turno', ['/barber/dashboard', BARBER, { shifts: [shift()] }, { functions: {
  'log-service': st => { Object.assign(st.tables.shifts[0], autoClosed); return { status: 409, json: { error: 'x', code: 'SHIFT_NOT_OPEN' } } },
  'open-shift': st => { const n = shift({ id: 'sh2', started_at: ago(0), created_at: ago(0) }); st.tables.shifts.unshift(n); return { status: 200, json: { shift: n } } },
} }], async ({ page, state }) => {
  await register(page).tap()
  await page.getByTestId('barber-service-option').first().tap()
  await page.getByTestId('barber-services-next').tap()
  await page.getByTestId('barber-payment-cash').tap(); await page.getByTestId('barber-payment-next').tap()
  await page.getByTestId('barber-tip-next').tap(); await page.getByTestId('barber-products-skip').tap()
  await page.getByTestId('barber-confirm').tap()
  await page.getByText(/esta venta no se guardó/).waitFor()
  assert.equal(await page.getByTestId('barber-wizard').count(), 0)
  assert.equal(await page.getByText(/Cliente registrado/).count(), 0)
  await page.getByRole('button', { name: 'Iniciar turno' }).tap()
  await page.getByRole('button', { name: 'Pausar' }).waitFor()
  assert.equal(await page.getByTestId('shift-notice').count(), 0)
  assert.equal(state.calls.filter(c => c[0] === 'log-service').length, 1)
})

await t('App abierta desde ayer con el turno cerrado a mano: al volver ofrece iniciar el de hoy', ['/barber/dashboard', BARBER, { shifts: [shift()] }, { functions: { 'close-shift': st => { Object.assign(st.tables.shifts[0], { ...autoClosed, close_source: 'manual', closed_at: new Date().toISOString() }); return { status: 200, json: { shift: st.tables.shifts[0] } } } } }], async ({ page, state }) => {
  await page.getByRole('button', { name: 'Cerrar turno' }).tap()
  await page.getByRole('button', { name: 'Sí, cerrar' }).tap()
  await page.getByText('Tu día ha finalizado. Hasta mañana.').waitFor()
  state.tables.shifts[0].closed_at = ago(30)
  await page.clock.install({ time: new Date(Date.now() + 26 * HOUR) })
  await comeBack(page)
  await page.getByRole('button', { name: 'Iniciar turno' }).waitFor()
  assert.equal(await page.getByTestId('shift-notice').count(), 0)
})

await t('Dashboard después de cerrar el día: las ventas del turno siguen contando', ['/barber/dashboard', BARBER, { shifts: [shift()], service_logs: CASE83.map(([p, b], i) => line(i + 1, p, b, 'closed')) }], async ({ page }) => {
  await page.getByText('$51,500').or(page.getByText('$51.500')).first().waitFor()
})

const daily = { id: 'd1', tenant_id: 't1', barber_id: 'b1', summary_date: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }), total_services: 4, total_revenue: 83000, barber_earnings: 51500, owner_earnings: 31500 }
await t('Mi Resumen con el día cerrado: no cae a cero y permite sumar una venta posterior', ['/barber/summary', BARBER, { daily_summaries: [daily], service_logs: CASE83.map(([p, b], i) => line(i + 1, p, b, 'closed')) }, { functions: { 'close-day': st => { st.tables.service_logs.forEach(l => { l.status = 'closed' }); return { status: 200, json: { summary: { ...daily, total_services: 5, barber_earnings: 61500 } } } } } }], async ({ page, state }) => {
  await page.getByRole('heading', { name: 'Día Cerrado' }).waitFor()
  assert.equal(await page.getByText('Servicios hoy').locator('xpath=following-sibling::div').innerText(), '4')
  assert.equal(await page.getByText('Cliente #4').count(), 1)
  assert.equal(await page.getByRole('button', { name: 'Actualizar el cierre' }).count(), 0)
  state.tables.service_logs.push(line(5, 20000, 10000))
  await page.reload()
  await page.getByRole('button', { name: 'Actualizar el cierre' }).tap()
  await page.getByRole('button', { name: 'Actualizar el cierre' }).waitFor({ state: 'detached' })
  assert.equal(await page.getByText('Servicios hoy').locator('xpath=following-sibling::div').innerText(), '5')
})

for (const [width, height] of [[320, 640], [390, 844], [1280, 900]]) {
  await t(`Configuración del dueño (${width} px): apagado al inicio, valida la hora y guarda`, ['/owner/settings', OWNER, {}, { width, height }], async ({ page, state }) => {
    const toggle = page.getByRole('switch', { name: /Cerrar los turnos olvidados/ })
    await toggle.waitFor()
    assert.equal(await toggle.isChecked(), false)
    assert.equal(await page.getByLabel('Cerrar a partir de las').count(), 0, 'apagado no muestra opciones')
    await toggle.click()
    const time = page.getByLabel('Cerrar a partir de las')
    assert.equal(await time.inputValue(), '02:00')
    assert.equal(await page.getByLabel('Después de estar sin uso').inputValue(), '90')
    await page.locator('.premium-auto-close').scrollIntoViewIfNeeded()
    await shot(page, `dueno-config-${width}`)
    await time.fill('18:00')
    await page.getByText('tiene que ser fuera del horario del local').waitFor()
    await page.locator('.premium-settings-save-button').click()
    assert.equal(state.updates.length, 0, 'no guarda una hora inválida')
    await time.fill('03:00')
    await page.getByLabel('Después de estar sin uso').selectOption('120')
    await page.locator('.premium-settings-save-button').click()
    await page.getByText('Configuración guardada exitosamente', { exact: true }).waitFor()
    const [, saved] = state.updates[0]
    assert.deepEqual([saved.auto_close_enabled, saved.auto_close_time, saved.auto_close_idle_minutes, 'timezone' in saved], [true, '03:00', 120, false])
    assert.deepEqual(saved.commission_rules, TENANT.commission_rules, 'no cambia comisiones')
    assert.equal(await noOverflow(page), true)
    for (const el of [toggle, time, page.getByLabel('Después de estar sin uso')]) {
      const box = await el.evaluate(n => { const r = (n.closest('.premium-auto-close-toggle') ?? n).getBoundingClientRect(); return r.height })
      assert.ok(box >= 44, `área táctil ${box}`)
    }
  })
}

await t('Sin la migración aplicada, la configuración no aparece y guardar no envía campos nuevos', ['/owner/settings', OWNER, { tenants: [Object.fromEntries(Object.entries(TENANT).filter(([k]) => !(k in AUTO)))] }], async ({ page, state }) => {
  await page.locator('.premium-settings-save-button').click()
  await page.getByText('Configuración guardada exitosamente', { exact: true }).waitFor()
  assert.equal(await page.getByText('Cierre automático de turnos').count(), 0)
  assert.equal(Object.keys(state.updates[0][1]).some(k => k.startsWith('auto_close')), false)
})

const event = extra => ({ id: 'e1', tenant_id: 't1', shift_id: 'sh1', barber_id: 'b1', kind: 'auto_closed', reason: 'forgotten_shift', shift_started_at: ago(20), total_services: 4, total_revenue: 83000, created_at: ago(1), ...extra })
await t('Inicio del dueño: avisa del turno que sigue abierto y del que se cerró solo; lo viejo o resuelto no aparece', ['/owner/live', OWNER, {
  profiles: [OWNER, BARBER, { ...BARBER, id: 'b2', display_name: 'Teo' }],
  shifts: [shift({ id: 'sh2', barber_id: 'b2' })],
  shift_close_events: [event(), event({ id: 'e2', shift_id: 'sh2', barber_id: 'b2', kind: 'attention_needed', reason: 'economic_inconsistency' }), event({ id: 'e3', shift_id: 'sh3', created_at: ago(40) }), event({ id: 'e4', shift_id: 'sh4', kind: 'attention_needed', reason: 'internal_error' })],
}], async ({ page }) => {
  const items = page.locator('.premium-shift-notice')
  await items.first().waitFor()
  const texts = await items.allInnerTexts()
  assert.equal(texts.length, 2, texts.join(' | '))
  assert.match(texts[0], /El turno de Teo sigue abierto[\s\S]*no coinciden[\s\S]*Ir a Historial/)
  assert.match(texts[1], /El turno de Nico se cerró solo[\s\S]*4 servicios y \$83\.000/)
  assert.equal(await noOverflow(page), true)
  await shot(page, 'dueno-avisos')
})

await t('Un aviso sin resolver no desaparece aunque después haya muchos cierres automáticos', ['/owner/live', OWNER, {
  profiles: [OWNER, BARBER],
  shifts: [shift({ id: 'sh2' })],
  // Como los devuelve la base: del más nuevo al más viejo. El pendiente es el último.
  shift_close_events: [...Array.from({ length: 35 }, (_, i) => event({ id: 'v' + i, shift_id: 'viejo' + i, created_at: ago(30 + i) })), event({ id: 'e2', shift_id: 'sh2', kind: 'attention_needed', reason: 'economic_inconsistency', created_at: ago(100) })],
}], async ({ page }) => {
  const items = page.locator('.premium-shift-notice')
  await items.first().waitFor()
  assert.match((await items.allInnerTexts()).join(' | '), /^El turno de Nico sigue abierto[\s\S]*cierre el turno desde su pantalla/)
})

await t('Si los avisos fallan, el Inicio del dueño funciona igual', ['/owner/live', OWNER, {}], async ({ page, state }) => {
  state.fail.add('shift_close_events')
  await page.reload()
  await page.getByText(/Facturación/).first().waitFor()
  assert.equal(await page.locator('.premium-shift-notice').count(), 0)
})

await browser.close()
console.log(`shift close E2E: ${passed} escenarios OK`)
