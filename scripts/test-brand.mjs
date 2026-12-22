// Marca única "Barberos" en todo lo que ve el usuario (pantallas, textos legales,
// título, manifiesto). Falla si reaparece una marca anterior.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const OLD = [/Aliada Barber[ií]as/, /BarberOS/]
const files = ['index.html', 'public/manifest.webmanifest']
const walk = dir => { for (const f of readdirSync(dir)) { const p = join(dir, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(tsx?|css|html)$/.test(f)) files.push(p) } }
walk('src')
const hits = []
for (const f of files) readFileSync(f, 'utf8').split('\n').forEach((line, i) => { if (OLD.some(re => re.test(line))) hits.push(`${f}:${i + 1}: ${line.trim()}`) })
assert.deepEqual(hits, [], 'marca anterior visible:\n' + hits.join('\n'))
const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'))
assert.match(manifest.name, /^Barberos/)
assert.equal(manifest.short_name, 'Barberos')
assert.match(readFileSync('index.html', 'utf8'), /<title>Barberos \| Gestión para barberías<\/title>/)
console.log(`brand: ${files.length} archivos con la marca Barberos`)
