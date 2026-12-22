import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../config/supabase'
import type { ShiftCloseEvent } from '../../types'
import { autoCloseReasonText } from '../../utils/autoClose'

type Notice = ShiftCloseEvent & { barberName: string }

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Avisos del cierre automático: turnos que siguen abiertos y necesitan al dueño, y
 * los que se cerraron solos en las últimas 24 horas. Es un agregado al panel: si la
 * consulta falla, no se muestra nada y el resto sigue igual.
 */
export function ShiftCloseNotices({ tenantId }: { tenantId: string }) {
  const [notices, setNotices] = useState<Notice[]>([])

  useEffect(() => {
    let alive = true
    const load = async () => {
      const { data: events, error } = await supabase
        .from('shift_close_events')
        .select('id, tenant_id, shift_id, barber_id, kind, reason, shift_started_at, total_services, total_revenue, created_at')
        .eq('tenant_id', tenantId)
        .order('created_at', { ascending: false })
        .limit(30)
      if (error || !events) return
      const rows = events as ShiftCloseEvent[]
      if (rows.length === 0) { if (alive) setNotices([]); return }
      const [{ data: open }, { data: people }] = await Promise.all([
        supabase.from('shifts').select('id').eq('tenant_id', tenantId).in('status', ['open', 'paused']),
        supabase.from('profiles').select('id, display_name').eq('tenant_id', tenantId),
      ])
      const stillOpen = new Set((open ?? []).map(s => s.id as string))
      const names = new Map((people ?? []).map(p => [p.id as string, p.display_name as string]))
      const since = Date.now() - DAY_MS
      const seen = new Set<string>()
      const visible = rows.filter(e => {
        const relevant = e.kind === 'attention_needed' ? stillOpen.has(e.shift_id) : new Date(e.created_at).getTime() >= since
        if (!relevant || seen.has(e.shift_id)) return false // un aviso por turno: el más reciente
        seen.add(e.shift_id)
        return true
      })
      visible.sort((a, b) => Number(b.kind === 'attention_needed') - Number(a.kind === 'attention_needed'))
      if (alive) setNotices(visible.map(e => ({ ...e, barberName: names.get(e.barber_id) ?? 'un barbero' })))
    }
    const refresh = () => { void load().catch(err => console.warn('Avisos de cierre no disponibles:', err)) }
    refresh()
    window.addEventListener('focus', refresh)
    return () => { alive = false; window.removeEventListener('focus', refresh) }
  }, [tenantId])

  if (notices.length === 0) return null
  return (
    <ul className="premium-shift-notices" aria-label="Avisos de turnos">
      {notices.map(n => {
        const day = new Date(n.shift_started_at).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Argentina/Buenos_Aires' })
        return n.kind === 'attention_needed' ? (
          <li key={n.id} className="premium-shift-notice attention">
            <strong>El turno de {n.barberName} sigue abierto</strong>
            Es del {day}. {autoCloseReasonText(n.reason)}
            {n.reason === 'economic_inconsistency' && <div><Link to="/owner/history">Ir a Historial</Link></div>}
            {n.reason === 'invalid_schedule' && <div><Link to="/owner/settings">Ir a Configuración</Link></div>}
          </li>
        ) : (
          <li key={n.id} className="premium-shift-notice">
            <strong>El turno de {n.barberName} se cerró solo</strong>
            Es del {day}: {n.total_services ?? 0} {n.total_services === 1 ? 'servicio' : 'servicios'} y ${(n.total_revenue ?? 0).toLocaleString('es-AR')} facturados.
          </li>
        )
      })}
    </ul>
  )
}
