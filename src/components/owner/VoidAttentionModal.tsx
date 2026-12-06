import { useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../../config/supabase'

/** What the owner is about to void, as shown in the History card. */
export interface VoidTarget {
  appointmentId: string
  barberName: string
  label: string // "Cliente #3" / "Venta de productos"
  time: string
  total: number
  tip: number
  others: number
}

export interface VoidResult {
  recalculated_appointments?: number
}

function fmtMoney(n: number): string {
  return `$${Math.round(n).toLocaleString('es-AR')}`
}

async function getAuthHeader(): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession()
  if (session?.access_token) return `Bearer ${session.access_token}`
  const { data: { session: refreshed } } = await supabase.auth.refreshSession()
  if (!refreshed?.access_token) throw new Error('Tu sesión venció. Volvé a ingresar.')
  return `Bearer ${refreshed.access_token}`
}

/**
 * Confirmation to void a wrongly registered attention. Only the owner sees it
 * (History is an owner screen and the server checks the role again).
 * Rendered in a portal: iOS paints fixed overlays inside a scrolling <main>
 * under the fixed bottom nav.
 */
export function VoidAttentionModal({ target, onClose, onVoided }: {
  target: VoidTarget
  onClose: () => void
  onVoided: (result: VoidResult) => void
}) {
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const confirm = async () => {
    if (submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const response = await fetch('/api/void-attention', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: await getAuthHeader() },
        body: JSON.stringify({ appointment_id: target.appointmentId, reason: reason.trim() || null }),
      })
      const payload = await response.json().catch(() => ({})) as VoidResult & { error?: string }
      if (!response.ok) throw new Error(payload.error || 'No se pudo anular la atención')
      onVoided(payload)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo anular la atención')
      setSubmitting(false)
    }
  }

  const row = (label: string, value: string) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px', color: '#475569' }}>
      <span>{label}</span><span style={{ fontWeight: 600, color: '#0F172A' }}>{value}</span>
    </div>
  )

  return createPortal(
    <div
      data-testid="void-attention-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="void-attention-title"
      style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', zIndex: 1000 }}
      onClick={() => { if (!submitting) onClose() }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{ background: '#fff', borderRadius: '16px', padding: '22px', width: '100%', maxWidth: '400px', boxSizing: 'border-box', fontFamily: 'Space Grotesk, sans-serif' }}
      >
        <h2 id="void-attention-title" style={{ fontFamily: 'Syne, sans-serif', fontWeight: 700, fontSize: '19px', color: '#0F172A', margin: '0 0 6px' }}>
          Anular atención
        </h2>
        <p style={{ margin: '0 0 16px', fontSize: '13px', color: '#64748B', lineHeight: 1.45 }}>
          Se saca de la caja, del historial y del panel del barbero. Si después hay otras atenciones de ese turno, se recalcula su comisión. No se puede deshacer.
        </p>

        <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '14px', display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '14px' }}>
          <div style={{ fontWeight: 600, color: '#0F172A', fontSize: '15px' }}>{target.barberName} · {target.label} · {target.time}</div>
          {row('Total cobrado', fmtMoney(target.total))}
          {target.tip > 0 && row('Propina', fmtMoney(target.tip))}
          {target.others > 0 && row('Productos', fmtMoney(target.others))}
        </div>

        <label htmlFor="void-reason" style={{ display: 'block', fontSize: '13px', color: '#64748B', marginBottom: '6px' }}>Motivo (opcional)</label>
        <input
          id="void-reason"
          data-testid="void-reason"
          type="text"
          maxLength={200}
          value={reason}
          onChange={e => setReason(e.target.value)}
          placeholder="Ej.: la cargó dos veces"
          style={{ width: '100%', boxSizing: 'border-box', background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '12px', fontSize: '16px', fontFamily: 'inherit', color: '#0F172A', outline: 'none' }}
        />

        {error && (
          <div role="alert" style={{ marginTop: '12px', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', padding: '10px 12px', color: '#DC2626', fontSize: '13px' }}>
            {error}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '18px' }}>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            style={{ background: 'transparent', border: '1px solid #E2E8F0', borderRadius: '10px', padding: '11px 16px', fontSize: '14px', color: '#475569', cursor: 'pointer', fontFamily: 'inherit', opacity: submitting ? 0.5 : 1 }}
          >
            Cancelar
          </button>
          <button
            type="button"
            data-testid="void-confirm"
            onClick={confirm}
            disabled={submitting}
            style={{ background: '#DC2626', color: '#fff', border: 'none', borderRadius: '10px', padding: '11px 16px', fontSize: '14px', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', opacity: submitting ? 0.6 : 1 }}
          >
            {submitting ? 'Anulando…' : 'Anular atención'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
