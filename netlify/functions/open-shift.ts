import { createClient } from '@supabase/supabase-js'
import { belongsToPreviousWorkday } from '../../src/utils/autoClose.ts'

const supabaseUrl = process.env.SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

const supabase = createClient(supabaseUrl, supabaseServiceKey)

/**
 * Get UTC start and end of the current Argentina day.
 * Returns ISO strings in UTC for filtering Supabase timestamps.
 */
function getArgentinaDayRange(): { start: string; end: string } {
  const nowUTC = new Date()
  const argentinaTime = new Date(nowUTC.getTime() - (3 * 60 * 60 * 1000))
  const year = argentinaTime.getUTCFullYear()
  const month = argentinaTime.getUTCMonth()
  const day = argentinaTime.getUTCDate()

  // Start of Argentina day (00:00 Argentina) in UTC
  const startArgentina = new Date(Date.UTC(year, month, day, 0, 0, 0, 0))
  const startUTC = new Date(startArgentina.getTime() + (3 * 60 * 60 * 1000))

  // End of Argentina day (23:59:59.999 Argentina) in UTC
  const endArgentina = new Date(Date.UTC(year, month, day, 23, 59, 59, 999))
  const endUTC = new Date(endArgentina.getTime() + (3 * 60 * 60 * 1000))

  return {
    start: startUTC.toISOString(),
    end: endUTC.toISOString()
  }
}

interface RequestBody {
  barber_id: string
  tenant_id?: string // optional, will be validated against barber's tenant
}

interface Shift {
  id: string
  tenant_id: string
  barber_id: string
  started_at: string
  closed_at: string | null
  paused_at: string | null
  status: 'open' | 'paused' | 'closed'
  total_services: number
  total_revenue: number
  barber_earnings: number
  owner_earnings: number
  created_at?: string
  updated_at?: string | null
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
    if (!body.barber_id) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Missing barber_id' }),
      }
    }

    // 1. Get barber profile to obtain tenant_id — also verifies ownership via user_id
    const { data: barberProfile, error: barberError } = await supabase
      .from('profiles')
      .select('tenant_id, is_active')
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
    if (!barberProfile.is_active) {
      return { statusCode: 403, headers, body: JSON.stringify({ error: 'La cuenta del barbero está desactivada' }) }
    }

    const tenantId = barberProfile.tenant_id

    // Verify tenant is active — block suspended tenants from writing data
    const { data: tenantStatus } = await supabase
      .from('tenants')
      .select('is_active, auto_close_enabled, auto_close_time, opening_time, timezone')
      .eq('id', tenantId)
      .single()

    if (!tenantStatus?.is_active) {
      return { statusCode: 403, headers, body: JSON.stringify({ error: 'Tenant suspendido' }) }
    }

    // Validate tenant_id if provided (must match barber's tenant)
    if (body.tenant_id && body.tenant_id !== tenantId) {
      return {
        statusCode: 403,
        headers,
        body: JSON.stringify({ error: 'Barber does not belong to this tenant' }),
      }
    }

    // 2. An active shift (open or paused, from any day) is returned instead of
    // creating a second one: the app may have been showing an old state.
    const { data: activeShift, error: shiftError } = await supabase
      .from('shifts')
      .select('*')
      .eq('barber_id', body.barber_id)
      .eq('tenant_id', tenantId)
      .in('status', ['open', 'paused'])
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (shiftError) {
      console.error('Shift query error:', shiftError)
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({ error: 'Failed to query existing shifts' }),
      }
    }

    if (activeShift) {
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          shift: activeShift,
          message: 'Open shift already exists',
        }),
      }
    }

    // 3. One shift per Argentina day and barber
    const { start: todayStart, end: todayEnd } = getArgentinaDayRange()

    const { data: todayShift, error: todayShiftError } = await supabase
      .from('shifts')
      .select('id, status, started_at, close_source')
      .eq('barber_id', body.barber_id)
      .eq('tenant_id', tenantId)
      .gte('started_at', todayStart)
      .lte('started_at', todayEnd)
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (todayShiftError) {
      console.error('Today shift query error:', todayShiftError)
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({ error: 'Failed to query today shifts' }),
      }
    }

    // Un turno que cerró el sistema no impide seguir trabajando ese día.
    if (todayShift && todayShift.close_source !== 'auto' && !belongsToPreviousWorkday(todayShift.started_at, new Date(), tenantStatus)) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({
          error: 'Ya existe un turno hoy. Solo se permite un turno por día por barbero.',
          existing_shift: todayShift
        }),
      }
    }

    // 4. Create new shift
    const newShift: Omit<Shift, 'id'> = {
      tenant_id: tenantId,
      barber_id: body.barber_id,
      started_at: new Date().toISOString(),
      closed_at: null,
      paused_at: null,
      status: 'open',
      total_services: 0,
      total_revenue: 0,
      barber_earnings: 0,
      owner_earnings: 0,
    }

    const { data: insertedShift, error: insertError } = await supabase
      .from('shifts')
      .insert(newShift)
      .select()
      .single()

    if (insertError) {
      console.error('Shift creation error:', insertError)
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({ error: 'Failed to create shift' }),
      }
    }

    // 4. Return success with full shift
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        shift: insertedShift,
        message: 'Shift opened successfully',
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
