import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

const supabase = createClient(supabaseUrl, supabaseServiceKey)

interface RequestBody {
  barber_id: string
  date: string // YYYY-MM-DD format
}

interface DailySummary {
  tenant_id: string
  barber_id: string
  summary_date: string
  total_services: number
  total_revenue: number
  barber_earnings: number
  owner_earnings: number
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
    if (!body.barber_id || !/^\d{4}-\d{2}-\d{2}$/.test(body.date ?? '')) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Missing required fields' }),
      }
    }

    // 1. Get barber profile to obtain tenant_id — also verifies ownership via user_id
    const { data: barberProfile, error: barberError } = await supabase
      .from('profiles')
      .select('tenant_id')
      .eq('id', body.barber_id)
      .eq('user_id', user.id)
      .single()

    if (barberError || !barberProfile) {
      console.error('Barber profile error:', barberError)
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ error: 'Barber not found' }),
      }
    }

    const tenantId = barberProfile.tenant_id

    // El resumen se recalcula en la base con todas las líneas válidas del día, en una
    // sola transacción (close_day, migración 20261224090000): repetir el cierre nunca
    // reemplaza los importes por ceros ni cuenta dos veces.
    const { data, error: closeError } = await supabase.rpc('close_day', {
      p_tenant_id: tenantId,
      p_barber_id: body.barber_id,
      p_date: body.date,
    })
    const outcome = data as { result: 'closed' | 'charge_in_progress'; summary?: DailySummary } | null

    if (closeError || !outcome) {
      console.error('Day close error:', closeError)
      return { statusCode: 500, headers, body: JSON.stringify({ error: 'Failed to close the day' }) }
    }
    if (outcome.result === 'charge_in_progress') {
      return {
        statusCode: 409,
        headers,
        body: JSON.stringify({ error: 'Se está guardando un cobro. Esperá unos segundos y volvé a intentar.', code: 'CHARGE_IN_PROGRESS' }),
      }
    }

    return { statusCode: 200, headers, body: JSON.stringify({ summary: outcome.summary }) }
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