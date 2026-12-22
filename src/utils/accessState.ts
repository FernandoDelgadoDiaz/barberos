// Estado de acceso derivado solo de fechas. Módulo puro (sin Supabase ni React)
// para poder probarlo con reloj y zona horaria controlados.

const MS_PER_DAY = 1000 * 60 * 60 * 24

/** Normaliza una fecha al inicio del día (comparaciones a nivel día). */
const startOfDay = (d: Date): Date => {
  const r = new Date(d)
  r.setHours(0, 0, 0, 0)
  return r
}

export type AccessState = {
  blocked: boolean
  /** true si el bloqueo/aviso corresponde a una suscripción paga vencida (no al trial) */
  isSubscription: boolean
  /** true si está dentro del período de gracia (acceso permitido, banner visible) */
  inGrace: boolean
  /** días restantes de gracia (0 = hoy es el último día) */
  graceDaysLeft: number
}

/**
 * Deriva el estado de acceso SOLO de fechas (no depende de que el cron
 * haya actualizado subscription_status):
 * - is_exempt_trial → acceso libre
 * - pagó alguna vez (subscription_ends_at != null):
 *     hoy <= subscription_ends_at + grace_days → acceso (banner si ya venció)
 * - nunca pagó: acceso hasta el instante trial_ends_at; después → paywall
 */
export function getAccessState(tenant: {
  is_exempt_trial?: boolean
  subscription_ends_at?: string | null
  grace_days?: number
  trial_ends_at?: string | null
}, now: Date = new Date()): AccessState {
  const none: AccessState = { blocked: false, isSubscription: false, inGrace: false, graceDaysLeft: 0 }

  if (tenant.is_exempt_trial) return none

  const today = startOfDay(now)

  if (tenant.subscription_ends_at) {
    const subEnd = startOfDay(new Date(tenant.subscription_ends_at))
    const graceDays = tenant.grace_days ?? 5
    const deadline = new Date(subEnd.getTime() + graceDays * MS_PER_DAY)

    if (today > deadline) {
      return { blocked: true, isSubscription: true, inGrace: false, graceDaysLeft: 0 }
    }
    if (today > subEnd) {
      const daysLeft = Math.round((deadline.getTime() - today.getTime()) / MS_PER_DAY)
      return { blocked: false, isSubscription: true, inGrace: true, graceDaysLeft: daysLeft }
    }
    return none
  }

  // Nunca pagó: rige la prueba gratuita hasta el instante guardado en
  // trial_ends_at (R-6). Antes se cortaba al inicio del día local del
  // vencimiento, lo que quitaba horas de la prueba prometida.
  if (tenant.trial_ends_at) {
    if (new Date(tenant.trial_ends_at).getTime() <= now.getTime()) {
      return { blocked: true, isSubscription: false, inGrace: false, graceDaysLeft: 0 }
    }
  }
  return none
}

