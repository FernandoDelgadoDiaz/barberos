// P-7: los textos legales no se publican ni se aceptan incompletos.
//   node scripts/test-legal.mjs                → comprobaciones (CI)
//   node scripts/test-legal.mjs --markdown     → imprime el texto para revisión
//   node scripts/test-legal.mjs --new-version  → guarda el texto actual en el historial
//                                                e indica la versión para LEGAL_VERSION
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { LEGAL_APPROVED, LEGAL_COMMERCIAL, LEGAL_ENTITY, LEGAL_READY, LEGAL_VERSION,
  isLegalReady, legalMissingFields } from '../src/legal/legal.ts'
import { legalCanonicalText, privacySections, termsSections } from '../src/legal/texts.ts'

const HISTORY = new URL('../src/legal/history/', import.meta.url)
const VERSION_RE = /^(\d{4}-\d{2}-\d{2})\+([0-9a-f]{12})$/
const sha = text => createHash('sha256').update(text).digest('hex')
/** La versión identifica el contenido: su sufijo es la huella del texto. */
const versionMatches = (version, text) => VERSION_RE.test(version) && version.split('+')[1] === sha(text).slice(0, 12)
const historyFiles = () => readdirSync(HISTORY).filter(f => f.endsWith('.json')).sort()

if (process.argv.includes('--new-version')) {
  const text = legalCanonicalText()
  const version = `${new Date().toISOString().slice(0, 10)}+${sha(text).slice(0, 12)}`
  const file = new URL(`${version}.json`, HISTORY)
  if (!existsSync(file)) writeFileSync(file, text)
  console.log(`Historial: src/legal/history/${version}.json\nPoné en src/legal/legal.ts: LEGAL_VERSION = '${version}'`)
  process.exit(0)
}

if (process.argv.includes('--markdown')) {
  const show = v => v.trim() || '⟨FALTA⟩'
  const e = Object.fromEntries(Object.entries(LEGAL_ENTITY).map(([k, v]) => [k, show(v)]))
  const md = (title, sections) => [`## ${title}`, `Versión ${LEGAL_VERSION}`, '',
    ...sections.flatMap(s => [`### ${s.title}`, ...s.body.map(p => p + '\n')])].join('\n')
  console.log([md('Términos y condiciones', termsSections(e)), md('Política de privacidad', privacySections(e))].join('\n\n'))
  process.exit(0)
}

let n = 0
const ok = name => { n++; console.log('  ✓', name) }
const sample = { legalName: 'Nombre de ejemplo', taxId: '00-00000000-0', address: 'Calle de ejemplo 123, Localidad, Provincia',
  contactEmail: 'contacto@example.invalid', jurisdiction: 'los tribunales de ejemplo' }

const all = e => [...termsSections(e), ...privacySections(e)].flatMap(s => [s.title, ...s.body]).join('\n')
assert.doesNotMatch(all(sample), /[[\]]|A COMPLETAR|undefined|null|NaN/, 'sin corchetes ni campos vacíos con datos completos')
for (const [k, v] of Object.entries(sample)) assert.ok(all(sample).includes(v), `el texto usa ${k}`)
for (const v of Object.values(LEGAL_COMMERCIAL)) assert.ok(all(sample).includes(String(v)), `el texto usa ${v}`)
ok('Con los datos completos, el texto no tiene corchetes ni huecos y usa cada dato')

assert.deepEqual(legalMissingFields({ ...sample, taxId: ' ' }), ['CUIT'])
assert.equal(isLegalReady(sample, false), false, 'sin aprobación no se publica')
assert.equal(isLegalReady({ ...sample, contactEmail: '' }, true), false, 'con un dato faltante no se publica')
assert.equal(isLegalReady(sample, true), true)
ok('Se publica solo con todos los datos y la aprobación de Fernando')

assert.equal(LEGAL_READY, isLegalReady(LEGAL_ENTITY, LEGAL_APPROVED))
if (LEGAL_READY) {
  assert.match(LEGAL_ENTITY.contactEmail, /^\S+@\S+\.\S+$/, 'correo de contacto válido')
  assert.match(LEGAL_ENTITY.taxId, /^\d{2}-\d{8}-\d$/, 'CUIT con formato 00-00000000-0')
}
ok(`Estado actual: ${LEGAL_READY ? 'publicado y exigido en el alta' : `no publicado (faltan: ${legalMissingFields().join(', ') || 'aprobación'})`}`)

// Versión ↔ contenido (P-7, hallazgo de OpenAI del 22/12).
const current = legalCanonicalText()
assert.match(LEGAL_VERSION, VERSION_RE, 'LEGAL_VERSION = "<fecha>+<huella de 12 caracteres>"')
assert.ok(versionMatches(LEGAL_VERSION, current),
  `El texto no corresponde a LEGAL_VERSION ${LEGAL_VERSION}. Un texto nuevo es una versión nueva: corré node scripts/test-legal.mjs --new-version`)
ok(`La versión ${LEGAL_VERSION} identifica exactamente el texto vigente`)

// Regresión del caso de OpenAI: cambiar 90 por 92 días y conservar la versión.
const altered = legalCanonicalText(LEGAL_ENTITY, { ...LEGAL_COMMERCIAL, retentionDaysAfterCancel: 92 })
assert.notEqual(altered, current)
assert.equal(versionMatches(LEGAL_VERSION, altered), false, 'otro texto no puede usar la misma versión')
const alteredVersion = `${LEGAL_VERSION.split('+')[0]}+${sha(altered).slice(0, 12)}`
assert.notEqual(alteredVersion, LEGAL_VERSION, 'el texto cambiado obliga a otra versión, aunque sea del mismo día')
ok('Regresión: cambiar 90 por 92 días con la misma versión falla; el texto nuevo exige otra versión')

// Historial: cada versión guarda su texto; el nombre del archivo es su huella.
const files = historyFiles()
assert.ok(files.includes(`${LEGAL_VERSION}.json`), `falta src/legal/history/${LEGAL_VERSION}.json (node scripts/test-legal.mjs --new-version)`)
for (const f of files) {
  const version = f.slice(0, -5)
  const text = readFileSync(new URL(f, HISTORY), 'utf8')
  assert.ok(versionMatches(version, text), `${f}: el contenido no corresponde a su versión (el historial no se edita)`)
  JSON.parse(text)
}
assert.equal(readFileSync(new URL(`${LEGAL_VERSION}.json`, HISTORY), 'utf8'), current)
ok(`Historial íntegro: ${files.length} versión(es), cada una con el texto exacto que identifica`)

// Nada de lo que ya está en master se borra ni se modifica (si hay historial de git).
let base = null
for (const ref of ['origin/master', 'master']) {
  try { execFileSync('git', ['rev-parse', '--verify', '-q', ref], { stdio: 'ignore' }); base = ref; break } catch { /* sin esa referencia */ }
}
if (base) {
  let published = []
  try { published = execFileSync('git', ['ls-tree', '--name-only', `${base}:src/legal/history`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean) } catch { /* todavía no existe en master */ }
  for (const f of published) {
    assert.ok(files.includes(f), `${f} está en ${base} y no se puede borrar`)
    const was = execFileSync('git', ['show', `${base}:src/legal/history/${f}`], { encoding: 'utf8' })
    assert.equal(readFileSync(new URL(f, HISTORY), 'utf8'), was, `${f} cambió respecto de ${base}`)
  }
  ok(`Historial de ${base} conservado sin cambios (${published.length} versión(es))`)
} else {
  ok('Sin referencia a master en este clon: control del historial publicado omitido')
}
console.log(`legal: ${n} comprobaciones OK`)
