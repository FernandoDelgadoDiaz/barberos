// Landing comercial: se ve en todos los anchos, dice la verdad y no depende de terceros.
// Sin red: cualquier pedido fuera del build se corta.
//   CHROMIUM_PATH=/ruta/chrome node scripts/e2e-landing.mjs dist-e2e
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const DIST = resolve(process.argv[2] || 'dist-e2e')
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' }
const commercial = readFileSync('src/config/commercial.ts', 'utf8')
const CONFIRMED = /const CONFIRMED = true/.test(commercial)

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' })
async function open(width, path = '/', extra = {}) {
  const context = await browser.newContext({ viewport: { width, height: width < 700 ? 844 : 900 }, isMobile: width < 700, hasTouch: width < 700, baseURL: 'http://app.test', locale: 'es-AR', ...extra })
  const requests = []
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    requests.push(url)
    if (url.host !== 'app.test') return route.abort()
    let file = join(DIST, url.pathname)
    if (!extname(url.pathname) || !existsSync(file)) file = join(DIST, 'index.html')
    return route.fulfill({ body: readFileSync(file), headers: { 'content-type': MIME[extname(file)] || 'application/octet-stream' } })
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(path)
  await page.locator('h1').waitFor()
  return { page, requests, errors, close: () => context.close() }
}

let passed = 0
const test = async (name, fn) => { await fn(); passed++; console.log(`ok - ${name}`) }

await Promise.all([360, 390, 430, 768, 1280, 1440].map(width => test(`${width}px: sin desborde, con ingreso y registro a la vista`, async () => {
  const s = await open(width)
  const { page } = s
  const size = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth])
  assert.equal(size[0], size[1], `desborde horizontal: ${size}`)
  const header = page.locator('header')
  for (const name of ['Ingresar', 'Probar gratis']) {
    const box = await header.getByRole('link', { name, exact: true }).boundingBox()
    assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.height >= 44, `${name} visible y táctil`)
  }
  // La acción principal se ve sin desplazar.
  const cta = await page.locator('.lp-hero').getByRole('link', { name: 'Probar gratis' }).boundingBox()
  assert.ok(cta.y + cta.height < page.viewportSize().height, 'acción principal en la primera pantalla')
  await page.evaluate(async () => {
    document.querySelectorAll('img').forEach(i => { i.loading = 'eager' })
    await Promise.all([...document.images].map(i => i.decode()))
  })
  assert.deepEqual(s.errors, [])
  await s.close()
})))

await test('los enlaces llevan al ingreso y al registro', async () => {
  const s = await open(390)
  assert.equal(await s.page.locator('header').getByRole('link', { name: 'Ingresar' }).getAttribute('href'), '/login')
  for (const link of await s.page.getByRole('link', { name: 'Probar gratis' }).all()) assert.equal(await link.getAttribute('href'), '/register')
  await s.page.locator('header').getByRole('link', { name: 'Ingresar' }).tap()
  await s.page.locator('#email').waitFor()
  await s.close()
})

await test('textos: voseo, sin emojis, sin promesas falsas ni datos de clientes', async () => {
  const s = await open(1280)
  await s.page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true }))
  const text = await s.page.locator('.lp').innerText()
  assert.doesNotMatch(text, /(^|[^\p{L}])(tú|puedes|tienes|quieres|eliges|registra tu|cancelas|configura tu)(?!\p{L})/iu)
  assert.doesNotMatch(text, /\p{Emoji_Presentation}|\uFE0F/u)
  assert.doesNotMatch(text, /tus colores|en vivo desde|La Barbería RG|\d+\s*% más|clientes satisfechos/i)
  // R-11: la promesa sobre comisiones es lo que hace la base (test-void-attention-sql).
  assert.match(text, /no modifica por sí solo lo que ya registraste\. Si anulás una atención, las siguientes de ese barbero en ese turno se recalculan con las reglas vigentes\./)
  assert.doesNotMatch(text, /lo que ya está cargado no cambia/)
  if (!CONFIRMED) {
    assert.doesNotMatch(text, /30\.000|\d+ días gratis|\d+ días de prueba/, 'sin precio ni días mientras no estén confirmados')
    assert.equal(await s.page.getByTestId('landing-price').count(), 0)
  }
  await s.close()
})

await test('las imágenes y las fuentes de la landing son propias', async () => {
  const s = await open(390)
  await s.page.evaluate(() => document.fonts.ready)
  const external = s.requests.filter(u => u.host !== 'app.test' && !/^fonts\.(googleapis|gstatic)\.com$/.test(u.host) && !u.host.endsWith('supabase.test'))
  assert.deepEqual(external.map(String), [])
  assert.ok(await s.page.evaluate(() => document.fonts.check("700 40px 'Barberos Display'") && document.fonts.check("400 17px 'Barberos Text'")))
  assert.match(await s.page.getByTestId('split-total').evaluate(el => getComputedStyle(el).fontFamily), /Barberos Numeros/)
  await s.close()
})

await test('la cuenta de ejemplo siempre cierra', async () => {
  const s = await open(390)
  const read = async id => Number((await s.page.getByTestId(id).innerText()).replace(/\D/g, ''))
  for (const [clients, price, pct] of [['10', '14000', '50'], ['7', '13500', '55'], ['25', '40000', '100'], ['1', '5000', '0']]) {
    await s.page.locator('#lp-clients').fill(clients)
    await s.page.locator('#lp-price').fill(price)
    await s.page.locator('#lp-pct').fill(pct)
    const [total, barber, owner] = [await read('split-total'), await read('split-barber'), await read('split-owner')]
    assert.equal(total, clients * price)
    assert.equal(barber, Math.round(total * pct / 100))
    assert.equal(barber + owner, total)
  }
  await s.close()
})

await test('con movimiento reducido no hay animaciones', async () => {
  const s = await open(1280, '/', { reducedMotion: 'reduce' })
  assert.equal(await s.page.evaluate(() => document.getAnimations().length), 0)
  await s.close()
})

await test('el ingreso genérico no repite la marca en el título', async () => {
  const s = await open(390, '/login')
  assert.equal(await s.page.locator('h1').innerText(), 'Ingresá a tu cuenta')
  await s.close()
})

await browser.close()
console.log(`e2e-landing: ${passed} pruebas OK`)
