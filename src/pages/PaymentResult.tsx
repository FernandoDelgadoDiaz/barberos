import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { confirmPayment } from '../hooks/useSubscription'

type Variant = 'exito' | 'pendiente' | 'error'
type View = Variant | 'confirmando' | 'sin_confirmar'

interface Props {
  variant: Variant
}

const WHATSAPP_URL = 'https://wa.me/542966785213'

// Esperas entre intentos de confirmación (el pago puede tardar unos segundos en figurar).
const CONFIRM_WAITS_MS = [0, 2000, 4000, 6000]

const CONTENT: Record<View, { emoji: string; title: string; message: string }> = {
  confirmando: {
    emoji: '⏳',
    title: 'Confirmando tu pago…',
    message: 'Tarda unos segundos. No cierres esta pantalla.',
  },
  sin_confirmar: {
    emoji: '⏳',
    title: 'Todavía no pudimos confirmar tu pago',
    message: 'No vuelvas a pagar. Si Mercado Pago lo aprobó, tu cuenta se activa sola en unos minutos. Si no se activa, escribinos.',
  },
  exito: {
    emoji: '✅',
    title: 'Pago recibido',
    message: 'Tu cuenta está activa. Ya podés seguir usando la aplicación.',
  },
  pendiente: {
    emoji: '⏳',
    title: 'Pago pendiente de confirmación',
    message: 'No hace falta que vuelvas a pagar. Apenas se acredite, tu cuenta se activará automáticamente.',
  },
  error: {
    emoji: '❌',
    title: 'Hubo un error con el pago',
    message: 'El pago no pudo completarse. Podés reintentarlo o contactarnos si el problema persiste.',
  },
}

const buttonStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '10px',
  padding: '14px 28px',
  background: '#2563EB',
  color: '#fff',
  border: 'none',
  borderRadius: '12px',
  fontFamily: 'Syne, sans-serif',
  fontWeight: 700,
  fontSize: '16px',
  textDecoration: 'none',
  cursor: 'pointer',
}

const secondaryButtonStyle: React.CSSProperties = {
  ...buttonStyle,
  background: 'transparent',
  color: '#475569',
  border: '1px solid #CBD5E1',
  fontSize: '15px',
  padding: '12px 24px',
}

/**
 * Página de retorno del checkout de MercadoPago (back_urls).
 * MP agrega payment_id a la dirección: con ese número se comprueba y acredita el pago
 * antes de decir que la cuenta está activa. El webhook (mp-webhook.ts) hace lo mismo
 * aunque el dueño no vuelva a esta pantalla.
 */
export function PaymentResult({ variant }: Props) {
  const [view, setView] = useState<View>(variant === 'exito' ? 'confirmando' : variant)
  useEffect(() => {
    if (variant !== 'exito') return
    let cancelled = false
    const run = async () => {
      const paymentId = new URLSearchParams(window.location.search).get('payment_id')
      for (const wait of paymentId ? CONFIRM_WAITS_MS : []) {
        await new Promise(resolve => setTimeout(resolve, wait))
        if (cancelled) return
        if (await confirmPayment(paymentId!) === 'active') {
          if (!cancelled) setView('exito')
          return
        }
      }
      if (!cancelled) setView('sin_confirmar')
    }
    void run()
    return () => { cancelled = true }
  }, [variant])

  const { emoji, title, message } = CONTENT[view]

  return (
    <div style={{
      minHeight: '100vh',
      background: '#F4F5F7',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '20px',
    }}>
      <div role="status" style={{ textAlign: 'center', maxWidth: '440px' }}>
        <div style={{ fontSize: '64px', marginBottom: '24px' }}>{emoji}</div>

        <h1 style={{
          fontFamily: 'Syne, sans-serif',
          fontWeight: 700,
          fontSize: '24px',
          color: '#0F172A',
          marginBottom: '16px',
          lineHeight: 1.3,
        }}>
          {title}
        </h1>

        <p style={{
          fontFamily: "'Space Grotesk', sans-serif",
          fontSize: '16px',
          color: '#475569',
          marginBottom: '32px',
          lineHeight: 1.6,
        }}>
          {message}
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', alignItems: 'center' }}>
          {view === 'confirmando' ? null : view === 'error' || view === 'sin_confirmar' ? (
            <>
              {/* Con <a> la app se recarga: así lee el vencimiento nuevo y no el anterior al pago. */}
              {view === 'error'
                ? <Link to="/owner" style={buttonStyle}>Reintentar pago</Link>
                : <a href="/owner" style={buttonStyle}>Volver al panel</a>}
              <a
                href={WHATSAPP_URL}
                target="_blank"
                rel="noopener noreferrer"
                style={secondaryButtonStyle}
              >
                Contactar por WhatsApp
              </a>
            </>
          ) : (
            <a href="/owner" style={buttonStyle}>Volver al panel</a>
          )}
        </div>
      </div>
    </div>
  )
}
