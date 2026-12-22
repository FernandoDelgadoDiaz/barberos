import { useCallback, useState } from 'react'
import { supabase } from '../config/supabase'

async function getAuthHeader(): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) {
    const { data: { session: refreshed } } = await supabase.auth.refreshSession()
    if (!refreshed?.access_token) throw new Error('No session')
    return `Bearer ${refreshed.access_token}`
  }
  return `Bearer ${session.access_token}`
}

export const formatPrice = (amount: number): string =>
  new Intl.NumberFormat('es-AR', {
    style: 'currency',
    currency: 'ARS',
    maximumFractionDigits: 0,
  }).format(amount)

export type PaymentLink = {
  init_point: string
  price: number
}

export { getAccessState } from '../utils/accessState'
export type { AccessState } from '../utils/accessState'

/**
 * Flujo de pago compartido entre el paywall (TrialExpiredGuard) y el
 * GraceBanner: genera el link via /api/create-payment y redirige a MP.
 */
export function useSubscriptionPayment() {
  const [payment, setPayment] = useState<PaymentLink | null>(null)
  const [payLoading, setPayLoading] = useState(false)
  const [payError, setPayError] = useState<string | null>(null)

  const requestPayment = useCallback(async (): Promise<PaymentLink | null> => {
    setPayLoading(true)
    setPayError(null)
    try {
      const authHeader = await getAuthHeader()
      const response = await fetch('/api/create-payment', {
        method: 'POST',
        headers: { 'Authorization': authHeader },
      })
      if (!response.ok) throw new Error(`Error ${response.status}`)
      const data = await response.json() as PaymentLink
      setPayment(data)
      return data
    } catch (err) {
      console.error('Error creating payment link:', err)
      setPayError('No se pudo generar el link de pago. Intentá de nuevo o contactanos.')
      return null
    } finally {
      setPayLoading(false)
    }
  }, [])

  const handlePay = useCallback(async () => {
    if (payLoading) return
    const link = payment ?? await requestPayment()
    if (link) window.location.href = link.init_point
  }, [payment, payLoading, requestPayment])

  return { payment, payLoading, payError, requestPayment, handlePay }
}
