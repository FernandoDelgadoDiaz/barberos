// Shared price rules (src/utils/money.ts): used by the signup screen, create-tenant
// and the owner's Services screen.  node scripts/test-money.mjs
import assert from 'node:assert/strict'
import { priceToCents, parsePriceInput, MAX_PRICE_CENTS } from '../src/utils/money.ts'

const ok = { 0.01: 1, 1: 100, 19.99: 1999, 1500.5: 150050, 99999999.99: MAX_PRICE_CENTS, [0.1 + 0.2]: 30 }
for (const [value, cents] of Object.entries(ok)) assert.equal(priceToCents(Number(value)), cents, `ok ${value}`)
for (const bad of [0, -1, 0.004, 0.005, 0.009, 0.00000001, 1e-7, 1.001, 1.005, 1.0001, 100000000, Infinity, NaN, '100', null, undefined]) {
  assert.equal(priceToCents(bad), null, `rejects ${String(bad)}`)
}
assert.equal(parsePriceInput('1500'), 150000)
assert.equal(parsePriceInput(' 1500,50 '), 150050)
assert.equal(parsePriceInput('0,01'), 1)
for (const bad of ['', '0', '0,00', '1,005', '1.2.3', '-5', '1e3', 'abc', '100000000']) assert.equal(parsePriceInput(bad), null, `input ${bad}`)
console.log('money: OK')
