// Reglas de pantalla del cierre automático de turnos. La decisión de cerrar vive en
// la base (auto_close_evaluate); acá solo se valida lo que el dueño configura y se
// explica lo que pasó.

export const AUTO_CLOSE_DEFAULTS = { enabled: false, time: '02:00', idleMinutes: 90 } as const
export const AUTO_CLOSE_IDLE_OPTIONS = [60, 90, 120, 180] as const

export interface AutoCloseTenant {
  auto_close_enabled?: boolean | null
  auto_close_time?: string | null
  opening_time?: string | null
  timezone?: string | null
}

const minutes = (value: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(value)
  if (!m) return null
  const h = Number(m[1]), min = Number(m[2])
  return h < 24 && min < 60 ? h * 60 + min : null
}

/** La hora de cierre tiene que caer con el local cerrado. Misma regla que en la base. */
export function autoCloseTimeError(opening: string, closing: string, time: string): string | null {
  const open = minutes(opening), close = minutes(closing), t = minutes(time)
  if (t === null) return 'Elegí una hora para el cierre automático.'
  if (open === null || close === null || open === close) return 'Revisá el horario del local antes de activar el cierre automático.'
  const inside = open < close ? t >= open && t < close : t >= open || t < close
  return inside ? 'La hora del cierre automático tiene que ser fuera del horario del local.' : null
}

const localClock = (date: Date, timeZone: string) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(date).map(p => [p.type, p.value]))
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) }
}

/**
 * Un turno abierto de madrugada, antes de la hora de cierre, es de la jornada
 * anterior: no impide abrir el turno de hoy. Solo con el cierre automático activado
 * y de madrugada (antes de la apertura); si no, rige "un turno por día" como siempre.
 */
export function belongsToPreviousWorkday(startedAt: string, now: Date, tenant: AutoCloseTenant): boolean {
  if (!tenant.auto_close_enabled) return false
  const cut = minutes(tenant.auto_close_time ?? ''), open = minutes(tenant.opening_time ?? '')
  if (cut === null || open === null || cut > open) return false
  const zone = tenant.timezone || 'America/Argentina/Buenos_Aires'
  const start = localClock(new Date(startedAt), zone), current = localClock(now, zone)
  return start.day === current.day && start.minute < cut && current.minute >= cut
}

/** Por qué un turno quedó abierto, en palabras del dueño. */
export function autoCloseReasonText(reason: string): string {
  switch (reason) {
    case 'economic_inconsistency': return 'Los importes de alguna atención no coinciden. Revisalas en Historial. Si no encontrás el error, pedile al barbero que cierre el turno desde su pantalla.'
    case 'invalid_schedule': return 'Revisá en Configuración el horario del local y la hora del cierre automático: tiene que ser con el local cerrado.'
    default: return 'No pudimos cerrarlo. Vamos a seguir intentando; si el aviso continúa, escribinos.'
  }
}
