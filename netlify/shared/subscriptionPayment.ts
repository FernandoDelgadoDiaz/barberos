import type { SupabaseClient } from '@supabase/supabase-js'

// Acreditación de un pago de Mercado Pago. La usan el aviso automático (mp-webhook)
// y la confirmación al volver del checkout (confirm-payment): mismo pago, mismo resultado.

interface MPPayment {
  id: number
  status: string
  external_reference?: string | null
  transaction_amount: number
  currency_id: string
  date_approved?: string | null
  metadata?: { tenant_id?: string }
}

export type CreditResult =
  | { outcome: 'credited' | 'already'; tenantId: string; endsAt: string }
  | { outcome: 'not_approved'; status: string }
  /** El pago no existe, o no corresponde a esta barbería: reintentar no lo arregla. */
  | { outcome: 'ignored' }
  /** Falla pasajera: no quedó nada a medias y hay que volver a intentar. */
  | { outcome: 'retry'; reason: string }

/**
 * Suma 1 mes calendario con clamping del día
 * (ej.: 31/ene + 1 mes = 28/feb, no 3/mar).
 */
function addOneMonth(date: Date): Date {
  const result = new Date(date.getTime())
  const day = result.getUTCDate()
  result.setUTCDate(1)
  result.setUTCMonth(result.getUTCMonth() + 1)
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate()
  result.setUTCDate(Math.min(day, lastDay))
  return result
}

/**
 * @param onlyTenant si viene, solo acredita pagos de esa barbería.
 */
export async function creditPayment(
  supabase: SupabaseClient, accessToken: string, paymentId: string, onlyTenant?: string,
): Promise<CreditResult> {
  const retry = (reason: string, detail?: unknown): CreditResult => {
    console.error(`Payment ${paymentId} not credited: ${reason}`, detail ?? '')
    return { outcome: 'retry', reason }
  }

  // Fuente de verdad: el pago se consulta siempre en la API de MP.
  const response = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: { 'Authorization': `Bearer ${accessToken}` },
  })
  if (response.status === 404) {
    console.error('Payment not found in MP:', paymentId)
    return { outcome: 'ignored' }
  }
  if (!response.ok) return retry('Failed to verify payment', response.status)
  const payment = await response.json() as MPPayment

  const tenantId = payment.external_reference || payment.metadata?.tenant_id
  if (!tenantId || (onlyTenant && tenantId !== onlyTenant)) {
    console.error('Payment without a matching tenant reference:', payment.id)
    return { outcome: 'ignored' }
  }

  // Los estados intermedios NO se insertan: el "approved" posterior chocaría
  // contra el UNIQUE y el pago nunca se acreditaría.
  if (payment.status !== 'approved') return { outcome: 'not_approved', status: payment.status }

  const { data: tenant, error: tenantError } = await supabase
    .from('tenants')
    .select('id, subscription_ends_at')
    .eq('id', tenantId)
    .maybeSingle()
  // Una base caída no es una barbería inexistente: hay que reintentar o el pago se pierde.
  // 22P02 = la referencia no es un id válido.
  if (tenantError && tenantError.code !== '22P02') return retry('Failed to load tenant', tenantError)
  if (!tenant) {
    console.error('Tenant not found for payment:', payment.id)
    return { outcome: 'ignored' }
  }

  const now = new Date()
  const currentEnd: string | null = tenant.subscription_ends_at

  // Solo escribe si nadie movió el vencimiento desde que se leyó. Así dos pagos
  // simultáneos no se pisan: el segundo reintenta y suma su propio mes.
  const extendTo = async (endsAt: string): Promise<boolean> => {
    const update = supabase
      .from('tenants')
      .update({
        subscription_status: 'active',
        subscription_ends_at: endsAt,
        last_payment_at: payment.date_approved ?? now.toISOString(),
        last_payment_id: String(payment.id),
      })
      .eq('id', tenantId)
    const { data, error } = await (currentEnd === null
      ? update.is('subscription_ends_at', null)
      : update.eq('subscription_ends_at', currentEnd)
    ).select('id')
    if (error) console.error('Tenant update error:', error)
    return !error && data?.length === 1
  }

  // Nuevo período: desde el máximo entre "hoy" y el fin del período vigente
  // (pagar antes de vencer no pierde días; pagar tarde arranca desde hoy).
  const periodStart = currentEnd && new Date(currentEnd) > now ? new Date(currentEnd) : now
  const periodEnd = addOneMonth(periodStart).toISOString()

  // Idempotencia: el INSERT actúa de lock (mp_payment_id es UNIQUE).
  const { error: insertError } = await supabase
    .from('subscription_payments')
    .insert({
      tenant_id: tenantId,
      mp_payment_id: String(payment.id),
      amount: payment.transaction_amount,
      currency: payment.currency_id,
      status: payment.status,
      period_start: periodStart.toISOString(),
      period_end: periodEnd,
      raw: payment,
    })

  if (insertError && insertError.code !== '23505') return retry('Failed to record payment', insertError)

  if (insertError) {
    // Pago ya registrado. Solo falta algo si el vencimiento quedó antes del período
    // que pagó (un intento anterior se cortó). Nunca se acorta: MP puede repetir el
    // aviso de un pago viejo cuando ya hay meses posteriores.
    const { data: recorded, error: recordedError } = await supabase
      .from('subscription_payments')
      .select('period_end')
      .eq('mp_payment_id', String(payment.id))
      .eq('tenant_id', tenantId)
      .maybeSingle()
    if (recordedError || !recorded) return retry('Failed to load recorded payment', recordedError)
    if (currentEnd && new Date(currentEnd) >= new Date(recorded.period_end)) {
      return { outcome: 'already', tenantId, endsAt: currentEnd }
    }
    return await extendTo(recorded.period_end)
      ? { outcome: 'already', tenantId, endsAt: recorded.period_end }
      : retry('Failed to activate subscription')
  }

  if (await extendTo(periodEnd)) {
    console.log(`Subscription extended: tenant=${tenantId} payment=${payment.id} until=${periodEnd}`)
    return { outcome: 'credited', tenantId, endsAt: periodEnd }
  }

  // Compensación: borrar el registro para que el reintento procese todo de nuevo.
  // Si el DELETE también falla, el reintento completa la extensión por el camino de arriba.
  const { error: deleteError } = await supabase
    .from('subscription_payments')
    .delete()
    .eq('mp_payment_id', String(payment.id))
  if (deleteError) console.error('Compensation delete also failed (retry will complete it):', deleteError)
  return retry('Failed to activate subscription')
}
