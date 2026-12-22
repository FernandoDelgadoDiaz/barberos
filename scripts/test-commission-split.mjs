// P-5: reparto en centavos enteros. node scripts/test-commission-split.mjs
import assert from 'node:assert/strict'
import { allocateLargestRemainder, splitAttention, toCents } from '../src/utils/commissionSplit.ts'

let n = 0
const check = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`) }

function invariants(input, r) {
  const total = input.pricesCents.reduce((a, b) => a + b, 0)
  assert.equal(r.totalCents, total)
  for (const v of [r.commissionBarberCents, r.commissionOwnerCents, ...r.lines.flatMap(l => [l.barberCents, l.ownerCents])]) {
    assert.ok(Number.isInteger(v) && v >= 0, `entero no negativo: ${v}`)
  }
  if (input.barberPct + input.ownerPct === 100) {
    assert.equal(r.commissionBarberCents + r.commissionOwnerCents, total, 'barbero + dueño = total de servicios')
  }
  assert.equal(r.totalBarberCents, r.commissionBarberCents + input.tipCents)
  assert.equal(r.totalOwnerCents, r.commissionOwnerCents + input.othersCents)
  if (r.lines.length) {
    assert.equal(r.lines.reduce((s, l) => s + l.barberCents, 0), r.totalBarberCents, 'líneas barbero = total barbero')
    assert.equal(r.lines.reduce((s, l) => s + l.ownerCents, 0), r.totalOwnerCents, 'líneas dueño = total dueño')
  }
  if (input.barberPct + input.ownerPct === 100) {
    r.lines.forEach((l, i) => {
      const extras = i === 0 ? input.tipCents + input.othersCents : 0
      assert.equal(l.barberCents + l.ownerCents, input.pricesCents[i] + extras, `línea ${i}: suma exacta`)
    })
  }
}

check('Caso de OpenAI: $0,01 al 50/50 → el medio centavo va una sola vez (barbero 1, dueño 0)', () => {
  const input = { pricesCents: [1], tipCents: 0, othersCents: 0, barberPct: 50, ownerPct: 50 }
  const r = splitAttention(input)
  invariants(input, r)
  assert.deepEqual([r.commissionBarberCents, r.commissionOwnerCents], [1, 0])
})

check('Tres servicios de $0,01 al 50/50: total 3 centavos, ninguno se pierde', () => {
  const input = { pricesCents: [1, 1, 1], tipCents: 0, othersCents: 0, barberPct: 50, ownerPct: 50 }
  const r = splitAttention(input)
  invariants(input, r)
  assert.deepEqual([r.commissionBarberCents, r.commissionOwnerCents], [2, 1])
  assert.deepEqual(r.lines.map(l => l.barberCents), [1, 1, 0], 'mayor resto: a igual fracción, la primera línea')
})

check('Porcentaje 33/67 sobre $100,00 con dos servicios desiguales', () => {
  const input = { pricesCents: [3333, 6667], tipCents: 0, othersCents: 0, barberPct: 33, ownerPct: 67 }
  const r = splitAttention(input)
  invariants(input, r)
  assert.equal(r.commissionBarberCents, 3300)
})

check('Propina y productos con centavos van enteros a barbero y dueño en la primera línea', () => {
  const input = { pricesCents: [1999, 1], tipCents: 151, othersCents: 4505, barberPct: 40, ownerPct: 60 }
  const r = splitAttention(input)
  invariants(input, r)
  assert.equal(r.lines[0].barberCents - Math.floor(r.commissionBarberCents * 1999 / 2000) >= 151, true)
})

check('owner_100 / sin regla: 100% barbero', () => {
  const input = { pricesCents: [12345, 678], tipCents: 99, othersCents: 1, barberPct: 100, ownerPct: 0 }
  const r = splitAttention(input)
  invariants(input, r)
  assert.equal(r.commissionOwnerCents, 0)
  assert.equal(r.totalBarberCents, 12345 + 678 + 99)
})

check('Venta solo de productos: sin líneas de servicio, totales = propina y productos', () => {
  const input = { pricesCents: [], tipCents: 500, othersCents: 4500, barberPct: 50, ownerPct: 50 }
  const r = splitAttention(input)
  invariants(input, r)
  assert.deepEqual([r.totalBarberCents, r.totalOwnerCents, r.lines.length], [500, 4500, 0])
})

check('Mayor resto: reparte exactamente y en proporción', () => {
  assert.deepEqual(allocateLargestRemainder(10, [1, 1, 1]), [4, 3, 3])
  assert.deepEqual(allocateLargestRemainder(10, [1, 2]), [3, 7], 'el centavo sobrante va a la mayor fracción')
  assert.deepEqual(allocateLargestRemainder(0, [5, 5]), [0, 0])
  assert.deepEqual(allocateLargestRemainder(7, [0, 0]), [7, 0])
})

check('5.000 atenciones al azar: siempre sumas exactas al centavo', () => {
  let seed = 42
  const rnd = (m) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % m }
  for (let k = 0; k < 5000; k++) {
    const lines = 1 + rnd(4)
    const pricesCents = Array.from({ length: lines }, () => 1 + rnd(5_000_000))
    const barberPct = rnd(101)
    const input = { pricesCents, tipCents: rnd(100_000), othersCents: rnd(100_000), barberPct, ownerPct: 100 - barberPct }
    invariants(input, splitAttention(input))
  }
})

// La barbería en producción: precios múltiplos de $500, reglas 50/50 y 100/0,
// propinas y productos en pesos. El resultado tiene que ser idéntico al cálculo
// anterior (flotante), servicio por servicio.
check('La Barbería: resultados idénticos al cálculo anterior en todos sus casos', () => {
  const old = (prices, tip, others, bp, op) => {
    const total = prices.reduce((a, b) => a + b, 0)
    const cb = total * bp / 100, co = total * op / 100
    return {
      tb: cb + tip, to: co + others,
      lines: prices.map((p, i) => [cb * (p / total) + (i === 0 ? tip : 0), co * (p / total) + (i === 0 ? others : 0)]),
    }
  }
  const catalog = [20000, 25000, 15000, 10000, 5000, 30000, 500, 4500, 3000]
  let cases = 0
  for (const [bp, op] of [[50, 50], [100, 0]]) {
    for (const a of catalog) for (const b of [null, ...catalog]) for (const tip of [0, 500, 10500, 1000]) for (const others of [0, 4500, 9000]) {
      const prices = b === null ? [a] : [a, b]
      const r = splitAttention({ pricesCents: prices.map(toCents), tipCents: toCents(tip), othersCents: toCents(others), barberPct: bp, ownerPct: op })
      const o = old(prices, tip, others, bp, op)
      assert.equal(r.totalBarberCents / 100, o.tb)
      assert.equal(r.totalOwnerCents / 100, o.to)
      r.lines.forEach((l, i) => {
        assert.equal(Math.round(o.lines[i][0] * 100), l.barberCents)
        assert.equal(Math.round(o.lines[i][1] * 100), l.ownerCents)
      })
      cases++
    }
  }
  assert.ok(cases > 1000)
})

console.log(`commission-split: ${n} escenarios OK`)
