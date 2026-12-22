// R-10: mientras CONFIRMED sea false, ninguna compilación muestra el precio ni los
// días de prueba, aunque se active VITE_PREVIEW_COMMERCIAL. Compila de verdad y
// mira la página resultante. Sin red: cualquier pedido fuera del build se corta.
//   CHROMIUM_PATH=/ruta/chrome node scripts/test-commercial-hidden.mjs
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'

if (/const CONFIRMED = true/.test(readFileSync('src/config/commercial.ts', 'utf8'))) {
  console.log('test-commercial-hidden: condiciones confirmadas, no hay nada que ocultar')
  process.exit(0)
}

const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.webp': 'image/webp', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' }
const BUILDS = [
  ['producción', [], {}],
  // Vite compila en desarrollo si el entorno trae NODE_ENV=development.
  ['NODE_ENV=development', ['--mode', 'development'], { NODE_ENV: 'development' }],
]
const root = mkdtempSync(join(tmpdir(), 'barberos-comercial-'))
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' })

try {
  await Promise.all(BUILDS.map(async ([name, args, env], i) => {
    const dist = join(root, String(i))
    await promisify(execFile)('npx', ['vite', 'build', '--outDir', dist, ...args], {
      env: { ...process.env, VITE_SUPABASE_URL: 'https://e2e.supabase.test', VITE_SUPABASE_ANON_KEY: 'e2e', VITE_PREVIEW_COMMERCIAL: '1', ...env },
    })
    for (const width of [390, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, baseURL: 'http://app.test', locale: 'es-AR' })
      await context.route('**/*', route => {
        const url = new URL(route.request().url())
        if (url.host !== 'app.test') return route.abort()
        let file = join(dist, url.pathname)
        if (!extname(url.pathname) || !existsSync(file)) file = join(dist, 'index.html')
        return route.fulfill({ body: readFileSync(file), headers: { 'content-type': MIME[extname(file)] || 'application/octet-stream' } })
      })
      const page = await context.newPage()
      await page.goto('/')
      await page.locator('h1').waitFor()
      await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true }))

      const where = `${name}, ${width}px`
      const terms = /30\.?000|\b1[45]\b|\d+\s+días/i
      const faq = page.locator('#preguntas details').filter({ hasText: '¿Cuánto cuesta?' })
      assert.equal(await page.locator('header a[href="#precio"]').count(), 0, `${where}: encabezado sin enlace a Precio`)
      assert.equal(await page.locator('#precio, [data-testid=landing-price]').count(), 0, `${where}: sin sección de precio`)
      assert.equal(await faq.count(), 1, `${where}: la pregunta sobre el costo existe`)
      assert.doesNotMatch(await faq.innerText(), terms, `${where}: preguntas frecuentes sin importe ni días`)
      const buttons = await page.locator('.lp-btn').allInnerTexts()
      assert.ok(buttons.length >= 4)
      for (const text of buttons) assert.doesNotMatch(text, terms, `${where}: botón "${text}"`)
      for (const text of await page.locator('.lp-hero small, .lp-close small').allInnerTexts()) assert.doesNotMatch(text, terms, `${where}: texto de confianza`)
      // Y en ninguna otra parte de la página (los importes del ejemplo no coinciden).
      assert.doesNotMatch(await page.locator('.lp').innerText(), /\$\s?30\.000|por mes por barbería|\d+ días (gratis|de prueba)|primeros \d+ días/i, where)
      await context.close()
      console.log(`ok - ${where}`)
    }
  }))
} finally {
  await browser.close()
  rmSync(root, { recursive: true, force: true })
}
console.log('test-commercial-hidden: condiciones ocultas en todas las compilaciones')
