import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

const supabase = createClient(supabaseUrl, supabaseServiceKey)

const TIMEOUT_MS = 8000 // 8 seconds timeout for Supabase operations

function timeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      setTimeout(() => reject(new Error(`Operation timed out after ${ms}ms`)), ms)
    })
  ])
}

interface RequestBody {
  shift_id: string
  tenant_id: string
  barber_id: string
}

interface Shift {
  id: string
  tenant_id: string
  barber_id: string
  started_at: string
  closed_at: string | null
  status: 'open' | 'paused' | 'closed'
  close_source: 'manual' | 'auto' | null
  total_services: number
  total_revenue: number
  barber_earnings: number
  owner_earnings: number
}

interface CloseShiftResult {
  result: 'closed' | 'already_closed' | 'charge_in_progress' | 'not_found'
  shift?: Shift
  issues?: string[]
}

interface NetlifyFunctionEvent {
  httpMethod: string
  body: string
  headers: Record<string, string>
}

export const handler = async (event: NetlifyFunctionEvent) => {
  // CORS headers
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json',
  }

  // Handle preflight
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 200,
      headers,
      body: '',
    }
  }

  // Only POST allowed
  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ error: 'Method not allowed' }),
    }
  }

  try {
    // --- JWT validation ---
    const authHeader = event.headers.authorization || event.headers.Authorization
    if (!authHeader?.startsWith('Bearer ')) {
      return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) }
    }
    const token = authHeader.replace('Bearer ', '')
    const { data: { user }, error: authError } = await supabase.auth.getUser(token)
    if (authError || !user) {
      return { statusCode: 401, headers, body: JSON.stringify({ error: 'Invalid token' }) }
    }

    const body: RequestBody = JSON.parse(event.body)

    // Validate required fields
    if (!body.shift_id || !body.tenant_id || !body.barber_id) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Missing required fields' }),
      }
    }

    // Verify barber_id belongs to the authenticated user
    const { data: profileCheck, error: profileCheckError } = await supabase
      .from('profiles')
      .select('id, tenant_id')
      .eq('id', body.barber_id)
      .eq('user_id', user.id)
      .single()
    if (profileCheckError || !profileCheck || profileCheck.tenant_id !== body.tenant_id) {
      return { statusCode: 403, headers, body: JSON.stringify({ error: 'Forbidden' }) }
    }

    // Verify tenant is active — block suspended tenants from writing data
    const { data: tenantStatus } = await supabase
      .from('tenants')
      .select('is_active')
      .eq('id', profileCheck.tenant_id)
      .single()

    if (!tenantStatus?.is_active) {
      return { statusCode: 403, headers, body: JSON.stringify({ error: 'Tenant suspendido' }) }
    }

    // El cálculo y el cierre ocurren en la base, en una sola transacción que bloquea
    // el turno (close_shift, migración 20261224090000). Es la misma función que usa
    // el cierre automático. Suma las líneas guardadas, también las que el cierre del
    // día ya marcó como cerradas; no recalcula comisiones.
    const { data, error: closeError } = await timeout(
      Promise.resolve(supabase.rpc('close_shift', {
        p_shift_id: body.shift_id,
        p_tenant_id: body.tenant_id,
        p_barber_id: body.barber_id,
      })),
      TIMEOUT_MS
    )
    const outcome = data as CloseShiftResult | null

    if (closeError || !outcome) {
      console.error('Shift close error:', closeError)
      return { statusCode: 500, headers, body: JSON.stringify({ error: 'Failed to close shift' }) }
    }
    if (outcome.result === 'not_found') {
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ error: 'Shift not found or does not belong to specified barber/tenant' }),
      }
    }
    if (outcome.result === 'charge_in_progress') {
      return {
        statusCode: 409,
        headers,
        body: JSON.stringify({ error: 'Se está guardando un cobro en este turno. Esperá unos segundos y volvé a intentar.', code: 'CHARGE_IN_PROGRESS' }),
      }
    }
    if (outcome.issues?.length) console.warn('Shift closed with inconsistencies:', body.shift_id, outcome.issues)

    // Repetir el cierre devuelve el turno tal como quedó, sin volver a escribirlo.
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        shift: outcome.shift,
        message: outcome.result === 'already_closed' ? 'Shift was already closed' : 'Shift closed successfully',
      }),
    }
  } catch (error: unknown) {
    console.error('Unhandled error:', error)
    const errorMessage = error instanceof Error ? error.message : 'Internal server error'
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: errorMessage }),
    }
  }
}