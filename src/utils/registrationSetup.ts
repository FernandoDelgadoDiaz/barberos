// Configuration for NEW registrations only. No financial records are calculated here.
import { centsToAmount, priceToCents } from './money.ts'
export type OwnerMode = 'manager' | 'barber_rules' | 'barber_owner100'
export interface SetupService {
  name: string
  base_price: number
  duration_min: number
}
export interface SetupRule {
  from_service: number
  to_service: number | null
  barber_pct: number
  owner_pct: number
}
export interface RegistrationSetup {
  version: 1
  opening_time: string
  closing_time: string
  owner_mode: OwnerMode
  services: SetupService[]
  commission_rules: { rules: SetupRule[]; resets_daily: true }
}

type Result = { ok: true; value: RegistrationSetup } | { ok: false; error: string }
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
const isTime = (v: unknown): v is string =>
  typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)

// Always derive a fresh, allowlisted object. Ignore no server-managed field by accident.
export function validateRegistrationSetup(input: unknown): Result {
  const fail = (error: string): Result => ({ ok: false, error })
  if (!isRecord(input) || input.version !== 1) return fail('La configuración no es válida.')
  const { opening_time, closing_time, owner_mode, services, commission_rules } = input
  if (!isTime(opening_time) || !isTime(closing_time) || opening_time === closing_time)
    return fail('Elegí horarios de apertura y cierre distintos y válidos.')
  if (owner_mode !== 'manager' && owner_mode !== 'barber_rules' && owner_mode !== 'barber_owner100')
    return fail('Indicá cómo vas a trabajar en tu barbería.')
  if (!Array.isArray(services) || services.length < 1 || services.length > 50)
    return fail('Cargá entre 1 y 50 servicios.')
  const cleanServices: SetupService[] = []
  const names = new Set<string>()
  for (const service of services) {
    if (!isRecord(service) || typeof service.name !== 'string')
      return fail('Cada servicio necesita un nombre.')
    const name = service.name.trim()
    const price = service.base_price
    const duration = service.duration_min
    if (!name || name.length > 80 || names.has(name.toLocaleLowerCase('es-AR')))
      return fail('Los nombres de los servicios deben ser únicos y tener hasta 80 caracteres.')
    const cents = priceToCents(price)
    if (cents === null)
      return fail('Cargá un precio de al menos $0,01, con hasta dos decimales, para cada servicio.')
    if (!isInt(duration, 1, 720))
      return fail('La duración de cada servicio debe estar entre 1 y 720 minutos.')
    names.add(name.toLocaleLowerCase('es-AR'))
    // Normalized to exact cents: 0.1 + 0.2 is stored as 0.3, never as float noise.
    cleanServices.push({ name, base_price: centsToAmount(cents), duration_min: duration })
  }
  if (!isRecord(commission_rules) || commission_rules.resets_daily !== true ||
      !Array.isArray(commission_rules.rules) || commission_rules.rules.length < 1 || commission_rules.rules.length > 20)
    return fail('Configurá entre 1 y 20 tramos de comisión.')
  let start = 1
  const rules: SetupRule[] = []
  for (const [i, rule] of commission_rules.rules.entries()) {
    if (!isRecord(rule) || rule.from_service !== start || !isInt(rule.barber_pct, 0, 100) ||
      !isInt(rule.owner_pct, 0, 100) || rule.barber_pct + rule.owner_pct !== 100)
      return fail('Los tramos deben ser consecutivos y repartir exactamente el 100%.')
    const last = i === commission_rules.rules.length - 1
    if (last ? rule.to_service !== null : !isInt(rule.to_service, start, 9999))
      return fail('El último tramo debe quedar abierto y los anteriores deben tener un final válido.')
    const end = rule.to_service as number | null
    rules.push({ from_service: start, to_service: end, barber_pct: rule.barber_pct, owner_pct: rule.owner_pct })
    if (end !== null) start = end + 1
  }
  return { ok: true, value: {
    version: 1, opening_time, closing_time, owner_mode, services: cleanServices,
    commission_rules: { rules, resets_daily: true }
  } }
}
