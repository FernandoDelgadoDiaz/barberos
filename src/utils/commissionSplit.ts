// Reparto de una atención en centavos enteros (P-5).
//
// Regla única, compartida por log-service y replicada en SQL por void_attention:
//   1. Todo se convierte a centavos enteros (precios, propina, productos).
//   2. Comisión del barbero sobre el total de servicios = redondeo al centavo más
//      cercano (medio centavo hacia arriba). Si los porcentajes suman 100, el
//      dueño recibe exactamente el resto: total − barbero. Así el remanente se
//      asigna una sola vez y barbero + dueño = total, sin centavos perdidos.
//   3. El reparto entre líneas (atención con varios servicios) usa el método del
//      mayor resto: cada línea recibe la parte entera y los centavos que sobran
//      van a las líneas con mayor fracción; a igual fracción, a la primera.
//      La parte del dueño en cada línea es precio de la línea − parte del barbero.
//   4. Propina: 100% barbero; productos: 100% dueño; ambos en la primera línea.
//
// Con importes en pesos enteros y porcentajes enteros que dan centavos exactos
// (el caso de La Barbería: 50/50 y 100/0 sobre precios múltiplos de $500) el
// resultado es idéntico al cálculo anterior.

export function toCents(amount: number): number {
  return Math.round(amount * 100)
}

export const fromCents = (cents: number): number => cents / 100

export interface SplitInput {
  /** Precio de cada servicio, en centavos (vacío en una venta solo de productos). */
  pricesCents: number[]
  tipCents: number
  othersCents: number
  /** Porcentaje del barbero de la regla que aplica (100 si no hay regla u owner_100). */
  barberPct: number
  /** Porcentaje del dueño de la regla que aplica (0 si no hay regla u owner_100). */
  ownerPct: number
}

export interface SplitLine {
  barberCents: number
  ownerCents: number
}

export interface SplitResult {
  totalCents: number
  commissionBarberCents: number
  commissionOwnerCents: number
  /** Una por servicio; incluye propina y productos en la primera. */
  lines: SplitLine[]
  totalBarberCents: number
  totalOwnerCents: number
}

function pctOf(totalCents: number, pct: number): number {
  return Math.round((totalCents * pct) / 100)
}

/** Reparte amountCents entre las líneas en proporción a weights (mayor resto). */
export function allocateLargestRemainder(amountCents: number, weights: number[]): number[] {
  const total = weights.reduce((a, b) => a + b, 0)
  if (weights.length === 0) return []
  if (total <= 0) return weights.map((_, i) => (i === 0 ? amountCents : 0))
  const bigAmount = BigInt(amountCents)
  const bigTotal = BigInt(total)
  const parts = weights.map((w, i) => {
    const num = bigAmount * BigInt(w)
    return { i, floor: num / bigTotal, rem: num % bigTotal }
  })
  let leftover = bigAmount - parts.reduce((sum, p) => sum + p.floor, 0n)
  const order = [...parts].sort((a, b) => (a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1))
  const result = parts.map(p => p.floor)
  for (const p of order) {
    if (leftover <= 0n) break
    result[p.i] += 1n
    leftover -= 1n
  }
  return result.map(n => Number(n))
}

export function splitAttention(input: SplitInput): SplitResult {
  const { pricesCents, tipCents, othersCents, barberPct, ownerPct } = input
  const totalCents = pricesCents.reduce((a, b) => a + b, 0)
  const commissionBarberCents = pctOf(totalCents, barberPct)
  const complementary = barberPct + ownerPct === 100
  const commissionOwnerCents = complementary ? totalCents - commissionBarberCents : pctOf(totalCents, ownerPct)

  const barberLines = allocateLargestRemainder(commissionBarberCents, pricesCents)
  const ownerLines = complementary
    ? pricesCents.map((p, i) => p - barberLines[i])
    : allocateLargestRemainder(commissionOwnerCents, pricesCents)

  const lines = pricesCents.map((_, i) => ({
    barberCents: barberLines[i] + (i === 0 ? tipCents : 0),
    ownerCents: ownerLines[i] + (i === 0 ? othersCents : 0),
  }))

  return {
    totalCents,
    commissionBarberCents,
    commissionOwnerCents,
    lines,
    totalBarberCents: commissionBarberCents + tipCents,
    totalOwnerCents: commissionOwnerCents + othersCents,
  }
}
