// Capturas REALES de la app para la landing, con una barbería ficticia.
// Usa el build de pruebas con Supabase y /api interceptados: no lee ni escribe
// datos reales. Las ganancias salen del mismo reparto que usa el servidor.
//
//   VITE_SUPABASE_URL=https://e2e.supabase.test VITE_SUPABASE_ANON_KEY=e2e npx vite build --outDir dist-e2e
//   CHROMIUM_PATH=/ruta/chrome node scripts/capture-product-screens.mjs dist-e2e <carpeta de salida>
//
// Salida: PNG de 390x844 a 2x. Las versiones .webp de public/landing se generan a
// partir de ellos.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { splitAttention, toCents, fromCents } from '../src/utils/commissionSplit.ts'

const DIST = resolve(process.argv[2] || 'dist-e2e')
const OUT = resolve(process.argv[3] || 'capturas')
assert.ok(existsSync(join(DIST, 'index.html')), `Falta el build en ${DIST}`)
mkdirSync(OUT, { recursive: true })
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }

// ── Barbería ficticia ────────────────────────────────────────────────────────
const DAY = '2026-11-14' // sábado
const NOW = new Date(`${DAY}T19:24:00-03:00`)
const RULES = [{ from_service: 1, to_service: 5, barber_pct: 50, owner_pct: 50 }, { from_service: 6, to_service: null, barber_pct: 60, owner_pct: 40 }]
const TENANT = { id: 't1', slug: 'barberia-central', name: 'Barbería Central', logo_url: null, is_active: true, is_exempt_trial: true, opening_time: '10:00', closing_time: '21:00', commission_rules: { resets_daily: true, rules: RULES }, created_at: '2026-08-01T12:00:00Z' }
const person = (id, display_name, role) => ({ id, user_id: `user-${id}`, tenant_id: 't1', role, display_name, works_as_barber: false, is_active: true, earning_mode: 'tenant_rules', created_at: '2026-08-01T12:00:00Z' })
const OWNER = person('own', 'Martín', 'owner')
const TEAM = [person('b1', 'Bruno', 'barber'), person('b2', 'Lautaro', 'barber'), person('b3', 'Nico', 'barber')]
const item = (id, name, base_price, category, duration_min = 30) => ({ id, tenant_id: 't1', name, base_price, category, duration_min, is_active: true })
const CATALOG = [
  item('s1', 'Corte', 14000, 'servicio'), item('s2', 'Corte + Barba', 19000, 'servicio', 45), item('s3', 'Barba', 9000, 'servicio', 20), item('s4', 'Diseño', 5000, 'servicio', 15),
  item('p1', 'Cera mate', 12000, 'producto'), item('p2', 'Agua mineral', 2000, 'producto'), item('p3', 'Aceite para barba', 15000, 'producto'),
]
// [barbero, hora, servicio, medio]. Sin propinas ni productos, para que la
// liquidación de la captura se pueda sumar a simple vista.
const VISITS = [
  ['b1', '10:12', 's1', 'efectivo'], ['b2', '10:25', 's2', 'transferencia'], ['b3', '10:40', 's1', 'efectivo'],
  ['b1', '11:05', 's2', 'transferencia'], ['b2', '11:30', 's1', 'efectivo'], ['b1', '12:10', 's1', 'efectivo'],
  ['b3', '12:20', 's2', 'transferencia'], ['b2', '14:15', 's3', 'efectivo'], ['b1', '15:02', 's1', 'transferencia'],
  ['b3', '15:20', 's1', 'efectivo'], ['b2', '16:05', 's2', 'transferencia'], ['b1', '16:30', 's2', 'efectivo'],
  ['b3', '17:10', 's1', 'transferencia'], ['b1', '17:48', 's1', 'efectivo'], ['b2', '18:20', 's1', 'efectivo'],
  ['b1', '19:06', 's2', 'transferencia'], ['b3', '19:15', 's3', 'efectivo'],
]
const byId = Object.fromEntries(CATALOG.map(c => [c.id, c]))
const count = {}
const LOGS = VISITS.map(([barber_id, hhmm, sid, payment_method], i) => {
  const n = (count[barber_id] = (count[barber_id] || 0) + 1)
  const rule = RULES.find(r => n >= r.from_service && (r.to_service === null || n <= r.to_service))
  const price = byId[sid].base_price
  const split = splitAttention({ pricesCents: [toCents(price)], tipCents: 0, othersCents: 0, barberPct: rule.barber_pct, ownerPct: rule.owner_pct })
  const barber = fromCents(split.totalBarberCents)
  const owner = fromCents(split.totalOwnerCents)
  const at = new Date(`${DAY}T${hhmm}:00-03:00`).toISOString()
  return {
    id: `log-${i}`, tenant_id: 't1', barber_id, service_id: sid, appointment_id: `a-${i}`, shift_id: `sh-${barber_id}`, status: 'completed',
    started_at: at, ended_at: at, created_at: at, payment_method, price_charged: price, tip_amount: 0, tip_payment_method: 'efectivo',
    others_amount: 0, others_payment_method: payment_method, barber_earning: barber, owner_earning: owner, service_number_today: n,
    profiles: { display_name: TEAM.find(t => t.id === barber_id).display_name },
    appointments: { total_price: price, total_barber_earning: barber, total_owner_earning: owner },
  }
}).reverse()
// Resto de la semana, para el historial.
const WEEK = [[9, 8], [10, 9], [11, 11], [12, 14], [13, 19]].flatMap(([d, n]) => Array.from({ length: n }, (_, i) => {
  const base = LOGS[(i * 5 + d) % LOGS.length]
  const at = new Date(`2026-11-${String(d).padStart(2, '0')}T${String(10 + (i % 10)).padStart(2, '0')}:${i % 2 ? '35' : '10'}:00-03:00`).toISOString()
  return { ...base, id: `w-${d}-${i}`, appointment_id: `wa-${d}-${i}`, started_at: at, ended_at: at, created_at: at }
}))
const EXPENSES = [{ id: 'e1', tenant_id: 't1', owner_id: 'own', amount: 18500, description: 'Navajas y talco', expense_date: DAY, created_at: `${DAY}T14:00:00Z` }]
const METRICS = {
  dia_mas_cortes: { fecha: '2026-11-07', total: 24 }, hora_pico: { hora: 18, total: 96 }, mes_top: { mes: '2026-10', total: 312 },
  barbero_estrella: { nombre: 'Bruno', servicios: 118, generado: 1862000 }, servicio_popular: { nombre: 'Corte', total: 402 }, ticket_promedio: 15600,
  historico: { total_servicios: 846, total_facturado: 13197000, total_owner: 6334000 },
  semana_actual: { servicios: 78, facturado: 1216000 }, semana_anterior: { servicios: 71, facturado: 1108000 },
  servicios_por_dia: [['2026-11-09', 8], ['2026-11-10', 9], ['2026-11-11', 11], ['2026-11-12', 14], ['2026-11-13', 19], ['2026-11-14', 17]].map(([dia, servicios]) => ({ dia, servicios, facturado: servicios * 15600 })),
  gastos_mes: 146000,
}

function fonts(url) { // fuentes de la app (Google Fonts), a través del proxy del entorno
  try { return execFileSync('curl', ['-sSfL', '-m', '20', '-A', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36', url]) } catch { return null }
}
const fontCache = new Map()

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' })
async function open(who, path, { width = 390, height = 844, scale = 2, week = false } = {}) {
  const phone = width < 700
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, isMobile: phone, hasTouch: phone, baseURL: 'http://app.test', locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires' })
  const exp = Math.floor(NOW.getTime() / 1000) + 36000
  const user = { id: who.user_id, aud: 'authenticated', role: 'authenticated', email: 'demo@barberia.test', app_metadata: {}, user_metadata: {}, created_at: '2026-08-01T12:00:00Z' }
  const session = { access_token: 'e2e.' + Buffer.from(JSON.stringify({ sub: who.user_id, exp })).toString('base64url') + '.sig', token_type: 'bearer', expires_in: 36000, expires_at: exp, refresh_token: 'r', user }
  if (who.user_id) await context.addInitScript(s => localStorage.setItem('barberos-auth-token', s), JSON.stringify(session))
  await context.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    if (/^fonts\.(googleapis|gstatic)\.com$/.test(url.host)) {
      if (!fontCache.has(req.url())) fontCache.set(req.url(), fonts(req.url()))
      const body = fontCache.get(req.url())
      return body ? route.fulfill({ body, headers: { 'content-type': url.host.includes('googleapis') ? 'text/css' : 'font/woff2', 'access-control-allow-origin': '*' } }) : route.abort()
    }
    if (url.host === 'app.test' && url.pathname === '/api/get-metrics') return route.fulfill({ json: METRICS })
    if (url.host === 'app.test') {
      let file = join(DIST, url.pathname)
      if (!extname(url.pathname) || !existsSync(file)) file = join(DIST, 'index.html')
      return route.fulfill({ body: readFileSync(file), headers: { 'content-type': MIME[extname(file)] || 'application/octet-stream' } })
    }
    if (url.host !== 'e2e.supabase.test') return route.fulfill({ status: 204, body: '' })
    if (url.pathname.startsWith('/auth/')) return route.fulfill({ json: user })
    const table = url.pathname.slice('/rest/v1/'.length)
    const q = url.searchParams
    const mine = (week ? [...LOGS, ...WEEK] : LOGS).filter(l => !q.get('barber_id') || q.get('barber_id') === `eq.${l.barber_id}`)
    let rows = { tenants: [TENANT], services_catalog: CATALOG, service_logs: mine, appointments: mine, daily_expenses: EXPENSES }[table] || []
    if (table === 'profiles') rows = q.get('role') ? TEAM : [who]
    if (table === 'shifts') rows = (q.get('status') || '').includes('open') ? [{ id: `sh-${who.id}`, tenant_id: 't1', barber_id: who.id, status: 'open', started_at: `${DAY}T13:05:00Z`, closed_at: null }] : []
    if (req.method() === 'HEAD') return route.fulfill({ status: 200, headers: { 'content-range': `*/${rows.length}`, 'access-control-expose-headers': 'content-range' }, body: '' })
    if ((req.headers().accept || '').includes('vnd.pgrst.object')) return rows.length ? route.fulfill({ json: rows[0] }) : route.fulfill({ status: 406, json: { code: 'PGRST116' } })
    return route.fulfill({ json: rows })
  })
  const page = await context.newPage()
  await page.clock.setFixedTime(NOW)
  await page.goto(path)
  await page.waitForTimeout(1500)
  await page.evaluate(() => document.fonts.ready)
  return { page, shot: (name, opts = {}) => page.screenshot({ path: join(OUT, `${name}.png`), ...opts }), close: () => context.close() }
}

const jobs = [
  async () => {
    const s = await open({}, '/register')
    await s.page.getByLabel('Nombre de tu barbería').fill('Barbería Central')
    await s.page.getByLabel('Apertura').fill('10:00')
    await s.page.getByRole('radio').first().check()
    await s.shot('registro-barberia')
    await s.page.getByRole('button', { name: 'Continuar' }).tap()
    await s.page.getByLabel('Nombre', { exact: true }).first().fill('Corte')
    await s.page.getByLabel('Precio en pesos ($)').first().fill('14000')
    await s.shot('registro-servicios')
    for (let i = 0; i < 8 && await s.page.getByText('Quitar').count(); i++) await s.page.getByText('Quitar').last().tap()
    await s.page.getByRole('button', { name: 'Continuar' }).tap()
    await s.page.getByRole('button', { name: '+ Agregar tramo' }).tap()
    await s.page.getByLabel('Hasta el cliente').fill('5')
    const pct = s.page.getByLabel('Barbero (%)'); await pct.nth(0).fill('50'); await pct.nth(1).fill('60')
    await s.page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0) })
    await s.shot('registro-comisiones')
    await s.close()
  },
  async () => { const s = await open(OWNER, '/owner/barbers'); await s.shot('dueno-barberos'); await s.close() },
  async () => { const s = await open(OWNER, '/owner/live'); await s.shot('dueno-inicio'); await s.shot('dueno-inicio-full', { fullPage: true })
    // Recorte de la liquidación del día (la barra inferior se oculta para no taparla).
    await s.page.addStyleTag({ content: 'nav{visibility:hidden!important}' })
    await s.page.getByText('Liquidación del día', { exact: true }).locator('xpath=..').screenshot({ path: join(OUT, 'liquidacion.png') })
    await s.close() },
  async () => { const s = await open(OWNER, '/owner/live', { width: 1280, height: 800, scale: 1.5 }); await s.shot('dueno-inicio-pc'); await s.close() },
  async () => { const s = await open(OWNER, '/owner/metrics'); await s.shot('dueno-metricas'); await s.shot('dueno-metricas-full', { fullPage: true }); await s.close() },
  async () => { const s = await open(OWNER, '/owner/history', { week: true }); await s.shot('dueno-historial'); await s.shot('dueno-historial-full', { fullPage: true }); await s.close() },
  async () => {
    const s = await open(TEAM[0], '/barber/dashboard'); await s.shot('barbero-turno'); await s.shot('barbero-turno-full', { fullPage: true })
    await s.page.getByRole('button', { name: /Registrar cliente/ }).click()
    await s.page.getByTestId('barber-wizard').waitFor()
    await s.page.getByTestId('barber-service-option').filter({ hasText: 'Corte + Barba' }).first().tap()
    await s.page.waitForTimeout(300); await s.shot('barbero-registrar')
    await s.page.getByTestId('barber-services-next').tap(); await s.page.getByTestId('barber-payment-transfer').tap()
    await s.page.waitForTimeout(300); await s.shot('barbero-pago')
    await s.close()
  },
  async () => { const s = await open(TEAM[0], '/barber/summary'); await s.shot('barbero-resumen'); await s.shot('barbero-resumen-full', { fullPage: true }); await s.close() },
]
await Promise.all(jobs.map(job => job()))
await browser.close()
console.log(`capturas en ${OUT}`)
