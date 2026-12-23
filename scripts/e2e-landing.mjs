// Landing comercial: se ve en todos los anchos, dice la verdad y no depende de terceros.
// Sin red: cualquier pedido fuera del build se corta.
//   CHROMIUM_PATH=/ruta/chrome node scripts/e2e-landing.mjs dist-e2e
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const DIST = resolve(process.argv[2] || 'dist-e2e')
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' }
const commercial = readFileSync('src/config/commercial.ts', 'utf8')
const CONFIRMED = /const CONFIRMED = true/.test(commercial)
const DAYS = Number(commercial.match(/trialDays: (\d+)/)[1])
const PRICE = '$' + Number(commercial.match(/monthlyPriceArs: (\d+)/)[1]).toLocaleString('es-AR')
const CTA = CONFIRMED ? `Probar ${DAYS} días gratis` : 'Probar gratis'

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' })
async function open(width, path = '/', extra = {}) {
  const context = await browser.newContext({ viewport: { width, height: width < 700 ? 844 : 900 }, isMobile: width < 700, hasTouch: width < 700, baseURL: 'http://app.test', locale: 'es-AR', ...extra })
  const requests = []
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    requests.push(url)
    // Lo único que responde la base simulada: el nombre público de una barbería ficticia.
    if (url.pathname.endsWith('/rpc/get_tenant_login_name')) return route.fulfill({ json: 'Barbería Central', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } })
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
  const cta = await page.locator('.lp-hero').getByRole('link', { name: CTA }).boundingBox()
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
  const links = await s.page.getByRole('link', { name: /^Probar/ }).all()
  assert.ok(links.length >= 3)
  for (const link of links) assert.equal(await link.getAttribute('href'), '/register')
  await s.page.locator('header').getByRole('link', { name: 'Ingresar' }).tap()
  await s.page.locator('#email').waitFor()
  await s.close()
})

await test('la portada pregunta cuánto quedó y dice las condiciones', async () => {
  const s = await open(390)
  const hero = s.page.locator('.lp-hero')
  assert.equal((await hero.locator('h1').innerText()).replace(/\s+/g, ' '), '¿Cuánto te quedó hoy?')
  assert.equal(await hero.locator('.lp-hero-actions > small').innerText(), CONFIRMED ? `Sin tarjeta. Después, ${PRICE} por mes.` : 'Sin tarjeta para empezar.')
  if (CONFIRMED) assert.match(await s.page.getByTestId('landing-price').innerText(), new RegExp(`\\${PRICE}[\\s\\S]*primeros ${DAYS} días`))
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
  assert.match(await s.page.getByTestId('live-owner').evaluate(el => getComputedStyle(el).fontFamily), /Barberos Numeros/)
  await s.close()
})

// R-12: cada foto publicada tiene su ficha (autor, página y licencia) y es exactamente la documentada.
await test('cada foto tiene su origen y su licencia documentados', async () => {
  const rights = readFileSync('docs/PHOTO_RIGHTS.md', 'utf8')
  const photos = readdirSync(join(DIST, 'landing')).filter(f => f.startsWith('foto-'))
  assert.ok(photos.length > 0)
  for (const photo of photos) {
    const row = rights.split('\n').find(line => line.includes(`\`${photo}\``))
    assert.ok(row, `${photo}: sin ficha en docs/PHOTO_RIGHTS.md`)
    assert.ok(row.includes(createHash('sha256').update(readFileSync(join(DIST, 'landing', photo))).digest('hex')), `${photo}: no es la foto documentada`)
  }
  const s = await open(390)
  const used = await s.page.evaluate(() => [...document.querySelectorAll('img')].flatMap(i => [i.getAttribute('src'), ...(i.getAttribute('srcset') || '').split(',').map(c => c.trim().split(' ')[0])]).filter(u => u?.includes('foto-')).map(u => u.split('/').pop()))
  assert.deepEqual([...new Set(used)].sort(), photos.sort())
  await s.close()
})

await test('el cierre en vivo siempre cierra y se ve dentro del celular', async () => {
  const s = await open(390, '/', { reducedMotion: 'reduce' })
  const { page } = s
  const number = text => Number(text.replace(/\D/g, ''))
  const read = async id => number(await page.getByTestId(id).innerText())
  const barbers = async () => (await page.getByTestId('live-barber').allInnerTexts()).map(number).reduce((a, b) => a + b, 0)
  const key = name => page.locator('.lp-keys').getByRole('button', { name })
  const check = async (total, owner) => {
    await page.waitForFunction(n => Number(document.querySelector('[data-testid=live-owner]').textContent.replace(/\D/g, '')) === n, owner)
    assert.equal(await read('live-total'), total)
    assert.equal(await barbers() + owner, total, 'barberos + dueño = cobrado')
    assert.equal(await read('live-cash') + await read('live-transfer'), total, 'efectivo + transferencia = cobrado')
  }
  // Entero dentro de la parte visible del celular (abajo se esfuma).
  const visible = async locator => {
    const [box, frame] = [await locator.boundingBox(), await page.locator('.lp-live').boundingBox()]
    return box.x >= frame.x && box.x + box.width <= frame.x + frame.width && box.y >= frame.y && box.y + box.height <= frame.y + frame.height * 0.85
  }
  await check(42000, 21000)
  await key(/^Corte \$/).tap(); await check(56000, 28000)
  for (const name of ['Bruno', 'Lautaro', 'Nico']) {
    const row = page.locator('.lp-live-screen li').first()
    assert.match(await row.innerText(), new RegExp(name), 'arriba, quien atendió último')
    assert.ok(await visible(row), `la fila de ${name} se ve`)
    await key(/^Barba/).tap()
  }
  await check(83000, 41500)
  await page.getByText('Listo. Esto ya no lo hacés más a mano.').waitFor()
  // Tiene un tope, y el importe más largo entra en la tarjeta.
  for (let i = 0; i < 36; i++) await key(/^Corte y barba/).tap()
  assert.ok(await key(/^Corte y barba/).isDisabled())
  const [right, limit] = await page.evaluate(() => { const range = document.createRange(); range.selectNodeContents(document.querySelector('.lp-live-card strong')); return [range.getBoundingClientRect().right, document.querySelector('.lp-live-card').getBoundingClientRect().right - 8] })
  assert.ok(right <= limit, `el importe se sale: ${right} de ${limit}`)
  assert.equal(await page.evaluate(() => document.querySelector('.lp-hero').scrollLeft), 0)
  await s.close()
})

// Alto útil de un teléfono con las barras del navegador a la vista.
await test('en el celular cada parte entra completa en la pantalla', async () => {
  await Promise.all([[390, 664], [360, 660]].map(async ([width, height]) => {
    const s = await open(width, '/', { viewport: { width, height } })
    await s.page.locator('.lp-keys button').first().tap()
    const parts = await s.page.evaluate(() => {
      const header = document.querySelector('header').offsetHeight
      return [...document.querySelectorAll('main > section')].map(e => ({ part: e.className, needs: e.offsetHeight + header }))
    })
    assert.ok(parts.length >= 5)
    assert.deepEqual(parts.filter(p => p.needs > height), [], `${width} × ${height}`)
    await s.close()
  }))
})

await test('las pantallas se cambian con los botones y deslizando', async () => {
  const s = await open(390, '/', { reducedMotion: 'reduce' })
  const { page } = s
  const inView = () => page.evaluate(() => { const list = document.querySelector('.lp-screens'); return Math.round(list.scrollLeft / list.clientWidth) })
  const tabs = page.locator('.lp-tabs button')
  await tabs.nth(1).tap()
  await page.waitForFunction(() => document.querySelectorAll('.lp-tabs button')[1].getAttribute('aria-pressed') === 'true')
  assert.equal(await inView(), 1)
  await page.evaluate(() => { const list = document.querySelector('.lp-screens'); list.scrollLeft = list.scrollWidth })
  await page.waitForFunction(() => document.querySelectorAll('.lp-tabs button')[2].getAttribute('aria-pressed') === 'true')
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

await test('el ingreso con enlace propio conserva el nombre de la barbería', async () => {
  const s = await open(390, '/login?tenant=barberia-central')
  await s.page.getByRole('heading', { name: 'Barbería Central', exact: true }).waitFor()
  await s.close()
})

// R-13: aro de foco visible (3:1 o más) y áreas táctiles de 44 px, sin excepciones.
// Recorre con Tab toda la página desde el principio y exige pasar por cada control.
async function focusAndTouch(page, where) {
  const small = await page.evaluate(() => [...document.querySelectorAll('a,button,summary,label.reg-check,label.reg-choice,input:not([type=radio]):not([type=checkbox])')]
    .filter(e => e.offsetParent && !e.closest('[aria-hidden=true]'))
    .map(e => ({ name: e.innerText || e.id || e.type, w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height) }))
    .filter(b => b.w < 44 || b.h < 44))
  assert.deepEqual(small, [], `${where}: áreas táctiles chicas`)
  // Enfocar el body devuelve el recorrido al principio; con blur() seguiría desde el último control usado.
  await page.evaluate(() => {
    document.body.tabIndex = -1
    document.body.focus()
    document.body.removeAttribute('tabindex')
    scrollTo(0, 0)
    window.visited = new Set()
  })
  let stops = 0
  for (; stops < 150; stops++) {
    await page.keyboard.press('Tab')
    const f = await page.evaluate(() => {
      const el = document.activeElement
      if (!el || el === document.body) return null
      window.visited.add(el)
      const css = getComputedStyle(el)
      const light = c => { const [r, g, b] = c.match(/[\d.]+/g).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
      // El aro va separado del control: se compara con el fondo que lo rodea.
      let bg = 'rgb(255,255,255)'
      for (let n = el.parentElement; n; n = n.parentElement) {
        const c = getComputedStyle(n).backgroundColor
        if (!/, 0\)$/.test(c)) { bg = c; break }
      }
      const [a, b] = [light(css.outlineColor), light(bg)].sort((x, y) => y - x)
      return { name: el.innerText || el.id || el.type, style: css.outlineStyle, width: parseFloat(css.outlineWidth), ratio: (a + 0.05) / (b + 0.05) }
    })
    if (!f) break
    assert.ok(f.style === 'solid' && f.width >= 3 && f.ratio >= 3, `${where}: foco poco visible en "${f.name}" (${f.style}, ${f.ratio.toFixed(2)}:1)`)
  }
  const missed = await page.evaluate(() => [...document.querySelectorAll('a[href],button:not(:disabled),summary,input:not(:disabled),select,textarea,[tabindex="0"]')]
    .filter(e => e.checkVisibility() && !e.closest('[aria-hidden=true]') && !window.visited.has(e))
    // De un grupo de opciones, Tab entra en una sola.
    .filter(e => e.type !== 'radio' || ![...window.visited].some(v => v.type === 'radio' && v.name === e.name))
    .map(e => e.innerText || e.id || e.type))
  assert.deepEqual(missed, [], `${where}: controles a los que no se llega con el teclado`)
}

// El reloj de un campo de hora es un control interno: el foco pasa ahí sin que el navegador
// marque el campo. Se mide en la pantalla lo que cambia al enfocarlo.
async function clockFocus(page, label) {
  const input = page.getByLabel(label, { exact: true })
  const box = await input.boundingBox()
  const clip = { x: box.x - 8, y: box.y - 8, width: box.width + 16, height: box.height + 16 }
  const shot = async () => (await page.screenshot({ clip })).toString('base64')
  await page.evaluate(() => document.activeElement?.blur())
  const before = await shot()
  await input.focus()
  let clock = false
  for (let i = 0; i < 6 && !clock; i++) {
    await page.keyboard.press('Tab')
    clock = await input.evaluate(el => document.activeElement === el && !el.matches(':focus-visible'))
  }
  assert.ok(clock, `${label}: Tab llega al reloj`)
  const after = await shot()
  return page.evaluate(async ([a, b, w]) => {
    const pixels = async src => {
      const img = new Image(); img.src = `data:image/png;base64,${src}`; await img.decode()
      const canvas = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height })
      const ctx = canvas.getContext('2d'); ctx.drawImage(img, 0, 0)
      return ctx.getImageData(0, 0, img.width, img.height)
    }
    const [p, q] = [await pixels(a), await pixels(b)]
    const scale = p.width / (w + 16)
    const count = { ring: {}, clock: {} }
    for (let i = 0; i < p.data.length; i += 4) {
      if ([0, 1, 2].every(k => Math.abs(p.data[i + k] - q.data[i + k]) < 8)) continue
      const [x, y] = [(i / 4 % p.width) / scale, Math.floor(i / 4 / p.width) / scale]
      const inside = x > 14 && x < w + 2 && y > 14 && y < q.height / scale - 14
      const zone = count[inside ? 'clock' : 'ring'], color = `${q.data[i]},${q.data[i + 1]},${q.data[i + 2]}`
      zone[color] = (zone[color] || 0) + 1
    }
    const ratio = zone => {
      const [color, n] = Object.entries(zone).sort((x, y) => y[1] - x[1])[0] || ['255,255,255', 0]
      const [r, g, b2] = color.split(',').map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 })
      return { color, n, ratio: 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b2 + 0.05) }
    }
    return { ring: ratio(count.ring), clock: ratio(count.clock) }
  }, [before, after, box.width])
}

await test('portada e ingreso: foco visible y áreas táctiles', async () => {
  await Promise.all([390, 768, 1280].flatMap(width => ['/', '/login', '/login?tenant=barberia-central'].map(async path => {
    const s = await open(width, path)
    await focusAndTouch(s.page, `${path} a ${width}px`)
    await s.close()
  })))
})

await test('«Escribinos por WhatsApp» mide 44 px o más en los seis anchos', async () => {
  await Promise.all([360, 390, 430, 768, 1280, 1440].map(async width => {
    const s = await open(width)
    const box = await s.page.getByRole('link', { name: 'Escribinos por WhatsApp' }).boundingBox()
    assert.ok(box.width >= 44 && box.height >= 44, `${width}px: ${box.width} × ${box.height}`)
    await s.close()
  }))
})

await test('registro: el foco se ve también en el reloj de Apertura y Cierre', async () => {
  await Promise.all([390, 1280].map(async width => {
    const s = await open(width, '/register')
    for (const label of ['Apertura', 'Cierre']) {
      const { ring, clock } = await clockFocus(s.page, label)
      assert.ok(ring.n > 200 && ring.ratio >= 3, `${label} a ${width}px: el campo pierde el aro (${ring.color}, ${ring.n} px)`)
      assert.ok(clock.n > 20 && clock.ratio >= 3, `${label} a ${width}px: el reloj no se distingue (${clock.color}, ${clock.ratio.toFixed(2)}:1)`)
    }
    await s.close()
  }))
})

await test('los cuatro pasos del registro: foco visible y áreas táctiles', async () => {
  const s = await open(390, '/register')
  const { page } = s
  const next = page.getByRole('button', { name: 'Continuar', exact: true })
  await page.getByLabel('Nombre de tu barbería').fill('Barbería Central')
  await page.getByRole('radio').first().check()
  await focusAndTouch(page, 'registro 1')
  await next.click()
  await page.getByLabel('Precio en pesos ($)').first().fill('14000')
  await page.getByRole('button', { name: '+ Agregar servicio' }).click()
  await focusAndTouch(page, 'registro 2')
  await page.getByRole('button', { name: 'Quitar' }).last().click()
  await next.click()
  await page.getByRole('button', { name: '+ Agregar tramo' }).click()
  await focusAndTouch(page, 'registro 3')
  await page.getByRole('button', { name: 'Usar un porcentaje fijo' }).click()
  await page.getByLabel('Barbero (%)').fill('50')
  await page.getByRole('checkbox').check()
  await next.click()
  await page.getByText('Paso 4 de 4').waitFor()
  await focusAndTouch(page, 'registro 4')
  await s.close()
})

await browser.close()
console.log(`e2e-landing: ${passed} pruebas OK`)
