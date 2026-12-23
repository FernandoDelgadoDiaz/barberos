import { createClient } from '@supabase/supabase-js'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { creditPayment } from '../shared/subscriptionPayment.ts'

const supabaseUrl = process.env.SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

const supabase = createClient(supabaseUrl, supabaseServiceKey)

interface NetlifyFunctionEvent {
  httpMethod: string
  headers: Record<string, string>
  body: string | null
  queryStringParameters: Record<string, string> | null
}

interface WebhookBody {
  type?: string
  topic?: string
  action?: string
  data?: {
    id?: string | number
  }
}

/**
 * Valida la firma x-signature de MercadoPago si MP_WEBHOOK_SECRET está configurado.
 * Formato: "ts=<unix>,v1=<hmac-sha256-hex>" sobre el manifest
 * "id:<data.id>;request-id:<x-request-id>;ts:<ts>;"
 * Si no hay secret configurado, se omite (el re-fetch a la API de MP sigue
 * siendo la fuente de verdad: un webhook falso no puede fabricar un pago aprobado).
 */
function isValidSignature(
  headers: Record<string, string>,
  dataId: string
): boolean {
  const secret = process.env.MP_WEBHOOK_SECRET
  if (!secret) return true

  const signature = headers['x-signature']
  const requestId = headers['x-request-id']
  if (!signature || !requestId) return false

  const parts = signature.split(',').reduce((acc, part) => {
    const [key, value] = part.split('=').map(s => s.trim())
    if (key && value) acc[key] = value
    return acc
  }, {} as Record<string, string>)

  const ts = parts['ts']
  const v1 = parts['v1']
  if (!ts || !v1) return false

  // MP exige el data.id en minúsculas si es alfanumérico
  const manifest = `id:${dataId.toLowerCase()};request-id:${requestId};ts:${ts};`
  const expected = createHmac('sha256', secret).update(manifest).digest('hex')

  const expectedBuf = Buffer.from(expected, 'hex')
  const receivedBuf = Buffer.from(v1, 'hex')
  if (expectedBuf.length !== receivedBuf.length) return false
  return timingSafeEqual(expectedBuf, receivedBuf)
}

/** Extrae el payment_id de los distintos formatos de notificación de MP. */
function extractPaymentId(event: NetlifyFunctionEvent): string | null {
  const qs = event.queryStringParameters ?? {}

  // Formato nuevo: ?type=payment&data.id=123
  if (qs['type'] === 'payment' && qs['data.id']) return qs['data.id']
  // Formato legacy (IPN): ?topic=payment&id=123
  if (qs['topic'] === 'payment' && qs['id']) return qs['id']

  // Body JSON: { "type": "payment", "data": { "id": "123" } }
  if (event.body) {
    try {
      const body = JSON.parse(event.body) as WebhookBody
      const isPayment = body.type === 'payment' || body.topic === 'payment'
        || (body.action?.startsWith('payment.') ?? false)
      if (isPayment && body.data?.id !== undefined) return String(body.data.id)
    } catch {
      // body no-JSON: se ignora
    }
  }

  return null
}

export const handler = async (event: NetlifyFunctionEvent) => {
  const headers = { 'Content-Type': 'application/json' }

  // MP envía POST; algunas notificaciones legacy llegan como GET
  if (event.httpMethod !== 'POST' && event.httpMethod !== 'GET') {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ error: 'Method not allowed' }),
    }
  }

  try {
    const paymentId = extractPaymentId(event)

    // Notificación que no es de pago (merchant_order, etc.) → 200 para que MP no reintente
    if (!paymentId) {
      return { statusCode: 200, headers, body: JSON.stringify({ ignored: true }) }
    }

    if (!isValidSignature(event.headers, paymentId)) {
      console.error('Invalid webhook signature for payment', paymentId)
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({ error: 'Invalid signature' }),
      }
    }

    const mpAccessToken = process.env.MP_ACCESS_TOKEN
    if (!mpAccessToken) {
      console.error('MP_ACCESS_TOKEN not configured')
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({ error: 'Payment provider not configured' }),
      }
    }

    const result = await creditPayment(supabase, mpAccessToken, paymentId)
    // 500 → MP reintenta; cualquier otro resultado es definitivo para esta notificación.
    if (result.outcome === 'retry') {
      return { statusCode: 500, headers, body: JSON.stringify({ error: result.reason }) }
    }
    return { statusCode: 200, headers, body: JSON.stringify({ received: true, outcome: result.outcome }) }
  } catch (error: unknown) {
    console.error('Unhandled error:', error)
    // Error inesperado → 500 para que MP reintente
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: 'Internal server error' }),
    }
  }
}
