// Money rules shared by the browser and the Netlify Functions.
// Prices are stored as numeric(10,2): whole cents, at most 99.999.999,99.

export const MAX_PRICE_CENTS = 9_999_999_999

/**
 * A price typed or sent as a number → whole cents, or null when it is not a
 * valid price: not finite, under one cent, more than two decimals, or above
 * the column maximum. 0.1 + 0.2 (float noise) counts as 30 cents; 0.00000001
 * or 1.001 are rejected instead of being silently rounded.
 */
export function priceToCents(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const cents = Math.round(value * 100)
  // Tolerance for binary float noise only, far below a tenth of a cent.
  if (Math.abs(value * 100 - cents) > 1e-6) return null
  if (cents < 1 || cents > MAX_PRICE_CENTS) return null
  return cents
}

/** Text from an input ("1500", "1500,50") → whole cents, or null. */
export function parsePriceInput(raw: string): number | null {
  const text = raw.trim().replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null
  return priceToCents(Number(text))
}

export const centsToAmount = (cents: number): number => cents / 100
