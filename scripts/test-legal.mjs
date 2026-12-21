// P-7: los textos legales no se publican ni se aceptan incompletos.
//   node scripts/test-legal.mjs              → comprobaciones (CI)
//   node scripts/test-legal.mjs --markdown   → imprime el texto para revisión
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { LEGAL_APPROVED, LEGAL_COMMERCIAL, LEGAL_CONTENT_SHA256, LEGAL_ENTITY, LEGAL_READY, LEGAL_VERSION,
  isLegalReady, legalMissingFields } from '../src/legal/legal.ts'
import { legalCanonicalText, privacySections, termsSections } from '../src/legal/texts.ts'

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

const actual = createHash('sha256').update(legalCanonicalText()).digest('hex')
assert.match(LEGAL_VERSION, /^\d{4}-\d{2}-\d{2}$/, 'la versión es una fecha, sin "borrador"')
assert.equal(LEGAL_CONTENT_SHA256, actual,
  `El texto cambió y la versión no. Poné en src/legal/legal.ts LEGAL_VERSION = '<fecha de hoy>' y LEGAL_CONTENT_SHA256 = '${actual}'`)
ok(`Versión ${LEGAL_VERSION} corresponde exactamente a este texto`)
console.log(`legal: ${n} comprobaciones OK`)
