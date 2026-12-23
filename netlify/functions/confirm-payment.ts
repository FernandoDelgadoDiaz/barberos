import { createClient } from '@supabase/supabase-js'
import { creditPayment } from '../shared/subscriptionPayment.ts'

const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

interface NetlifyFunctionEvent {
  httpMethod: string
  headers: Record<string, string>
  body: string | null
}

const reply = (statusCode: number, body: object) => ({
  statusCode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

/**
 * El dueño vuelve del checkout con el número de pago: se consulta en MP y, si está
 * aprobado y es de su barbería, se acredita en el momento. Así el acceso no depende
 * de que llegue el aviso automático. Repetirlo no suma otro mes.
 */
export const handler = async (event: NetlifyFunctionEvent) => {
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Method not allowed' })
  try {
    const token = event.headers.authorization?.startsWith('Bearer ') ? event.headers.authorization.slice(7) : null
    if (!token) return reply(401, { error: 'Unauthorized' })
    const { data: { user } } = await supabase.auth.getUser(token)
    if (!user) return reply(401, { error: 'Unauthorized' })

    // La barbería sale siempre del perfil del token, nunca del body.
    const { data: profile } = await supabase
      .from('profiles')
      .select('role, tenant_id')
      .eq('user_id', user.id)
      .single()
    if (profile?.role !== 'owner' || !profile.tenant_id) return reply(403, { error: 'Forbidden: owner role required' })

    let paymentId: unknown
    try { paymentId = (JSON.parse(event.body ?? '{}') as { payment_id?: unknown } | null)?.payment_id } catch { /* queda sin id */ }
    if (typeof paymentId !== 'string' || !/^\d{1,20}$/.test(paymentId)) return reply(400, { error: 'Invalid payment_id' })

    const accessToken = process.env.MP_ACCESS_TOKEN
    if (!accessToken) return reply(500, { error: 'Payment provider not configured' })

    const result = await creditPayment(supabase, accessToken, paymentId, profile.tenant_id)
    if (result.outcome === 'credited' || result.outcome === 'already') {
      return reply(200, { active: true, subscription_ends_at: result.endsAt })
    }
    if (result.outcome === 'ignored') return reply(404, { error: 'Payment not found' })
    return reply(result.outcome === 'retry' ? 503 : 200, { active: false })
  } catch (error: unknown) {
    console.error('Unhandled error:', error)
    return reply(500, { error: 'Internal server error' })
  }
}
