import { createClient } from '@supabase/supabase-js'

// Anula una atención mal cargada. SOLO el dueño: el barbero le avisa que se
// equivocó y el dueño la anula desde el Historial. Todo el trabajo (copia para
// auditoría, borrado, renumeración y recálculo de comisiones) lo hace la función
// de Postgres void_attention() en una sola transacción.
const supabase = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_REASON_LENGTH = 200

interface NetlifyFunctionEvent {
  httpMethod: string
  body: string
  headers: Record<string, string>
}

export const handler = async (event: NetlifyFunctionEvent) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json',
  }
  const reply = (statusCode: number, payload: Record<string, unknown>) => ({ statusCode, headers, body: JSON.stringify(payload) })
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' }
  if (event.httpMethod !== 'POST') return reply(405, { error: 'Método no permitido' })

  try {
    const authHeader = event.headers.authorization || event.headers.Authorization
    if (!authHeader?.startsWith('Bearer ')) return reply(401, { error: 'No autorizado' })
    const { data: { user }, error: authError } = await supabase.auth.getUser(authHeader.slice(7))
    if (authError || !user) return reply(401, { error: 'Sesión inválida' })

    let body: unknown
    try { body = JSON.parse(event.body) } catch { return reply(400, { error: 'Solicitud inválida' }) }
    const appointmentId = body && typeof body === 'object' && 'appointment_id' in body ? body.appointment_id : null
    const rawReason = body && typeof body === 'object' && 'reason' in body ? body.reason : null
    if (typeof appointmentId !== 'string' || !UUID_RE.test(appointmentId)) return reply(400, { error: 'Atención inválida' })
    if (rawReason !== null && rawReason !== undefined && typeof rawReason !== 'string') return reply(400, { error: 'Motivo inválido' })
    const reason = typeof rawReason === 'string' ? rawReason.trim().slice(0, MAX_REASON_LENGTH) : null

    const { data: owner, error: ownerError } = await supabase
      .from('profiles')
      .select('id, tenant_id')
      .eq('user_id', user.id)
      .eq('role', 'owner')
      .single()
    if (ownerError || !owner?.id) return reply(403, { error: 'Solo el dueño puede anular atenciones' })

    // void_attention vuelve a comprobar que la atención sea de la barbería de este dueño.
    const { data, error } = await supabase.rpc('void_attention', {
      p_appointment_id: appointmentId,
      p_owner_profile_id: owner.id,
      p_reason: reason || null,
    })
    if (error) {
      const message = error.message || ''
      // Una atención de otra barbería se responde igual que una inexistente.
      if (message.includes('appointment_not_found') || message.includes('forbidden')) {
        return reply(404, { error: 'La atención no existe o ya fue anulada' })
      }
      console.error('void_attention failed:', error)
      return reply(500, { error: 'No se pudo anular la atención. Intentá de nuevo.' })
    }
    return reply(200, { success: true, ...(data && typeof data === 'object' ? data : {}) })
  } catch (error) {
    console.error('Void attention error:', error)
    return reply(500, { error: 'No se pudo anular la atención' })
  }
}
