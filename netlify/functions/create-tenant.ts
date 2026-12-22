import { randomUUID } from 'node:crypto'
import { createClient, isAuthApiError } from '@supabase/supabase-js'
import { validateRegistrationSetup } from '../../src/utils/registrationSetup.ts'
import { LEGAL_READY, LEGAL_VERSION } from '../../src/legal/legal.ts'

const supabaseUrl = process.env.SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

const supabase = createClient(supabaseUrl, supabaseServiceKey)

interface RequestBody {
  barberia_name: string
  slug: string
  owner_name: string
  owner_email: string
  owner_password: string
  primary_color?: string
  secondary_color?: string
  contact_phone?: string
  setup?: unknown
  website?: unknown // honeypot: must stay empty
  accept_terms?: unknown
  terms_version?: unknown
}

interface TenantInsert {
  id: string
  slug: string
  name: string
  primary_color: string
  secondary_color: string
  commission_rules: {
    rules: Array<{
      from_service: number
      to_service: number | null
      barber_pct: number
      owner_pct: number
    }>
    resets_daily: boolean
  }
  is_active: boolean
  contact_phone?: string | null
  opening_time?: string
  closing_time?: string
}

interface NetlifyFunctionEvent {
  httpMethod: string
  body: string
}

const defaultCommissionRules = {
  rules: [
    { from_service: 1, to_service: 1, barber_pct: 100, owner_pct: 0 },
    { from_service: 2, to_service: null, barber_pct: 50, owner_pct: 50 }
  ],
  resets_daily: true
}

const defaultServices = [
  { name: 'Corte', base_price: 1500, duration_min: 30 },
  { name: 'Barba', base_price: 800, duration_min: 20 },
  { name: 'Cejas', base_price: 500, duration_min: 15 },
  { name: 'Diseño', base_price: 2000, duration_min: 45 }
]

const MIN_PASSWORD_LENGTH = 8
const MAX_PASSWORD_LENGTH = 72 // bcrypt limit in Supabase Auth
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_SIGNUPS_PER_HOUR = 10
// P-6: con OWNER_EMAIL_VERIFICATION=required el dueño nuevo tiene que confirmar
// su correo antes de ingresar (requiere SMTP propio configurado en Supabase).
// Sin la variable, el alta queda como hasta hoy (correo confirmado al crear).
const requireEmailVerification = () => process.env.OWNER_EMAIL_VERIFICATION === 'required'

interface CreatedIds { userId?: string; tenantId?: string }
interface StepError { message?: string; status?: number; code?: string }

// R-4: the atomic hourly cap lives in a database trigger on tenants
// (migration 20261223090000_signup_hourly_cap.sql); it raises this message.
const isSignupCapError = (e: StepError | null | undefined) => Boolean(e?.message?.includes('signup_rate_limited'))
const isUniqueViolation = (e: StepError | null | undefined) => e?.code === '23505'
const isEmailTaken = (e: StepError | null | undefined) =>
  e?.code === 'email_exists' || e?.code === 'user_already_exists' || e?.status === 422 && /already/i.test(e?.message ?? '')

/**
 * Reason codes travel with every refusal so the screen can tell an e-mail
 * already registered from a slug already taken, and knows when to show the
 * support reference instead of inviting a blind retry.
 */
export type SignupFailureReason = 'email_taken' | 'slug_taken' | 'rate_limited' | 'retry' | 'support'

/**
 * P-3: whether Auth answered a definitive "no" (nothing was created) or the
 * outcome is unknown. supabase-js returns network failures and 502/503/504 as an
 * AuthRetryableFetchError (status 0 or 5xx) instead of throwing, and the account
 * may already exist on the server. Only an AuthApiError with a 4xx status is a
 * definitive rejection; anything else must be verified before answering.
 */
const isDefinitiveAuthRejection = (e: unknown) =>
  isAuthApiError(e) && typeof e.status === 'number' && e.status >= 400 && e.status < 500

/**
 * 'ours': the account exists with this attempt's mark. 'foreign': an account
 * with that id exists without the mark. 'inconclusive': anything else. A 404
 * (even user_not_found) does not prove absence after an uncertain create: the
 * write may become visible later, so it is never read as "nothing was saved".
 */
type AuthCreateCheck = 'ours' | 'foreign' | 'inconclusive'

/**
 * Look the account up by the id the server generated for this attempt, and
 * accept it as ours only if it carries this attempt's mark. Never searches by
 * e-mail: an account with the same address may belong to someone else.
 */
async function checkCreatedAccount(userId: string, attemptId: string): Promise<AuthCreateCheck> {
  try {
    const { data } = await supabase.auth.admin.getUserById(userId)
    if (data?.user) return data.user.app_metadata?.signup_attempt_id === attemptId ? 'ours' : 'foreign'
    return 'inconclusive'
  } catch {
    return 'inconclusive'
  }
}

/** Wait before the second (and last) check. Overridable only for tests. */
const DEFAULT_RECHECK_DELAY_MS = 1500
const recheckDelayMs = () => {
  const value = Number(process.env.SIGNUP_RECHECK_DELAY_MS)
  return Number.isFinite(value) && value >= 0 && value <= 5000 ? value : DEFAULT_RECHECK_DELAY_MS
}
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * P-3: bounded verification after an uncertain create. At most two lookups by
 * id: if the first is inconclusive (a write that is not visible yet, a generic
 * 404, a network error), wait once and look again.
 */
async function verifyUncertainCreate(userId: string, attemptId: string): Promise<AuthCreateCheck> {
  const first = await checkCreatedAccount(userId, attemptId)
  if (first !== 'inconclusive') return first
  await sleep(recheckDelayMs())
  return checkCreatedAccount(userId, attemptId)
}

/**
 * Undo a partially created signup, newest first. Every step runs even if an
 * earlier one fails or throws (the query builders are PromiseLike, not Promise:
 * they have no .catch), and every returned error is checked.
 *
 * P-3: the ids are generated by the server BEFORE each write, so they are known
 * even when a write succeeded and its response was lost. Deletes are scoped to
 * those ids only (never to the email or the slug), and a row or account that is
 * already absent counts as undone. Returns the steps that could not be undone
 * (empty = clean, a retry is safe).
 */
async function cleanupFailedSignup(created: CreatedIds): Promise<string[]> {
  const problems: string[] = []
  const step = async (label: string, action: () => PromiseLike<{ error: StepError | null }>, absentIsOk = false) => {
    try {
      const { error } = await action()
      if (error && !(absentIsOk && (error.status === 404 || error.code === 'user_not_found'))) {
        problems.push(`${label}: ${error.message ?? 'error'}`)
      }
    } catch (err) {
      problems.push(`${label}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  const { tenantId, userId } = created
  if (tenantId) {
    await step('services_catalog', () => supabase.from('services_catalog').delete().eq('tenant_id', tenantId))
    if (userId) await step('profiles', () => supabase.from('profiles').delete().eq('tenant_id', tenantId).eq('user_id', userId))
    await step('tenants', () => supabase.from('tenants').delete().eq('id', tenantId))
  }
  if (userId) await step('auth user', () => supabase.auth.admin.deleteUser(userId), true)
  if (problems.length) console.error('Signup cleanup incomplete — manual review needed', { tenantId, userId, problems })
  return problems
}

export const handler = async (event: NetlifyFunctionEvent) => {
  // CORS headers
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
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
    const body: RequestBody = JSON.parse(event.body)

    // Validate required fields
    if (!body.barberia_name || !body.slug || !body.owner_name || !body.owner_email || !body.owner_password) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Missing required fields' }),
      }
    }

    // Same minimums the signup screen shows, enforced here too (R-3).
    if (typeof body.owner_password !== 'string' || body.owner_password.length < MIN_PASSWORD_LENGTH || body.owner_password.length > MAX_PASSWORD_LENGTH) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: `La contraseña debe tener entre ${MIN_PASSWORD_LENGTH} y ${MAX_PASSWORD_LENGTH} caracteres.` }) }
    }
    if (typeof body.owner_email !== 'string' || !EMAIL_RE.test(body.owner_email.trim()) || body.owner_email.length > 254) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Ingresá un correo electrónico válido.' }) }
    }
    // Anti-abuse without paid services (R-4): a field people never see or fill.
    if (typeof body.website === 'string' && body.website.trim() !== '') {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'No pudimos procesar el registro.' }) }
    }
    // P-7: aceptación obligatoria de la versión vigente de Términos y Privacidad,
    // solo cuando los textos están completos y aprobados (LEGAL_READY). Mientras
    // tanto el alta funciona como en producción: no se pide ni se registra nada.
    // LEGAL_REQUIRE_ACCEPTANCE=1 lo fuerza en las pruebas (solo puede endurecer).
    const termsRequired = LEGAL_READY || process.env.LEGAL_REQUIRE_ACCEPTANCE === '1'
    if (termsRequired && (body.accept_terms !== true || body.terms_version !== LEGAL_VERSION)) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Para crear la cuenta tenés que aceptar los términos y condiciones y la política de privacidad vigentes. Si la página estaba abierta hace mucho, recargala.' }) }
    }

    // Validate contact_phone (required, min 8 chars)
    if (!body.contact_phone || body.contact_phone.trim().length < 8) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'contact_phone is required and must be at least 8 characters' }),
      }
    }

    // Validate slug format (lowercase letters, numbers, hyphens)
    const slugRegex = /^[a-z0-9-]+$/
    if (!slugRegex.test(body.slug)) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Slug must contain only lowercase letters, numbers, and hyphens' }),
      }
    }

    // Validate the optional new registration contract BEFORE creating any auth user.
    // Legacy clients retain the previous create-only behavior.
    const validated = body.setup === undefined ? null : validateRegistrationSetup(body.setup)
    if (validated && !validated.ok) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: validated.error }) }
    }
    const setup = validated?.ok ? validated.value : null

    // Anti-abuse (R-4): global cap on new shops per hour. Fails open if the count
    // itself fails, so a database hiccup never blocks a genuine signup.
    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    const { count: recentSignups, error: recentError } = await supabase
      .from('tenants')
      .select('id', { count: 'exact', head: true })
      .gte('created_at', since)
    if (recentError) console.error('Signup rate check failed (allowing):', recentError)
    else if ((recentSignups ?? 0) >= MAX_SIGNUPS_PER_HOUR) {
      return { statusCode: 429, headers, body: JSON.stringify({ error: 'Estamos recibiendo muchos registros. Probá de nuevo en un rato.', reason: 'rate_limited' }) }
    }

    // Check if slug already exists
    const { data: existingTenant, error: slugError } = await supabase
      .from('tenants')
      .select('id')
      .eq('slug', body.slug)
      .single()

    if (existingTenant) {
      return {
        statusCode: 409,
        headers,
        body: JSON.stringify({ error: 'Ese enlace ya está en uso. Elegí otro.', reason: 'slug_taken' }),
      }
    }
    if (slugError && slugError.code !== 'PGRST116') { // PGRST116 = no rows returned
      console.error('Slug check error:', slugError)
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({ error: 'Failed to check slug availability' }),
      }
    }

    // Auth y base no comparten transacción: cada paso creado se registra y, ante
    // cualquier falla (error devuelto o excepción), se deshace en orden inverso.
    // P-3: each attempt is identified by the server before anything is written.
    // The ids travel with the writes (auth id, tenant id) and in the account's
    // app_metadata, so a lost response can still be undone by id, and support
    // can find an incomplete attempt by its reference without matching emails.
    const attemptId = randomUUID()
    const newUserId = randomUUID()
    const newTenantId = randomUUID()
    const created: CreatedIds = {}
    const reply = (statusCode: number, reason: SignupFailureReason, error: string, withReference = false) => ({
      statusCode,
      headers,
      body: JSON.stringify(withReference ? { error, reason, reference: attemptId } : { error, reason }),
    })
    const needsSupport = () => reply(500, 'support',
      'No pudimos confirmar si tu barbería se creó. No reintentes con el mismo correo: escribinos a soporte con este código.', true)
    const fail = async (step: string, detail: unknown, outcome?: { statusCode: number; reason: SignupFailureReason; error: string }) => {
      console.error(`Signup step failed: ${step}`, { attemptId, ...created, detail })
      const problems = await cleanupFailedSignup(created)
      if (problems.length) {
        console.error('Signup attempt needs support review', { attemptId, ...created, problems })
        return reply(500, 'support',
          'No pudimos crear tu barbería y quedó un registro incompleto. Escribinos a soporte con este código antes de reintentar.', true)
      }
      return outcome
        ? reply(outcome.statusCode, outcome.reason, outcome.error)
        : reply(500, 'retry', 'No pudimos crear tu barbería. No se guardó nada: podés intentar de nuevo.')
    }

    try {
      // 1. Create auth user (id assigned here, so a lost response can be verified)
      let authUser: { user: { id: string } | null } | null = null
      let authError: unknown = null
      try {
        const res = await supabase.auth.admin.createUser({
          id: newUserId,
          email: body.owner_email,
          password: body.owner_password,
          email_confirm: !requireEmailVerification(),
          // P-7: constancia de aceptación en la cuenta, fijada por el servidor
          // (app_metadata no es editable por el usuario).
          app_metadata: {
            ...(termsRequired ? { terms_version: LEGAL_VERSION, terms_accepted_at: new Date().toISOString() } : {}),
            signup_attempt_id: attemptId,
            signup_tenant_id: newTenantId,
          },
          user_metadata: {
            name: body.owner_name,
            role: 'owner'
          }
        })
        authUser = res.data
        authError = res.error
      } catch (thrown) {
        authError = thrown
      }

      if (authError || !authUser?.user) {
        console.error('Auth create error:', { attemptId, authError })
        // An existing account is never touched (it may be someone else's, or an
        // earlier incomplete signup): definitive refusal, nothing was created.
        if (isEmailTaken(authError as StepError)) {
          return reply(409, 'email_taken', 'Ya hay una cuenta con este correo. Si ya creaste tu barbería, ingresá desde el login. Si el registro anterior quedó incompleto, escribinos a soporte.')
        }
        if (!isDefinitiveAuthRejection(authError)) {
          // Uncertain outcome (lost response, 5xx, exception): the account may
          // exist now or appear later. Verify by the generated id and this
          // attempt's mark; never answer "nothing was saved" from a negative check.
          const check = await verifyUncertainCreate(newUserId, attemptId)
          if (check !== 'ours') {
            console.error('Signup outcome unconfirmed — support review', { attemptId, userId: newUserId, check })
            return needsSupport()
          }
          // The account was created by this attempt: resume the signup once.
          console.warn('Auth response lost but account confirmed by id; resuming', { attemptId })
        } else {
          return reply(500, 'retry', 'No pudimos crear tu cuenta. No se guardó nada: podés intentar de nuevo.')
        }
      }
      created.userId = newUserId

      // 2. Create tenant
      const tenantInsert: TenantInsert = {
        id: newTenantId,
        slug: body.slug,
        name: body.barberia_name,
        primary_color: body.primary_color || '#1a1a2e',
        secondary_color: body.secondary_color || '#C8A97E',
        commission_rules: setup?.commission_rules ?? defaultCommissionRules,
        ...(setup ? { opening_time: setup.opening_time, closing_time: setup.closing_time } : {}),
        is_active: true,
        contact_phone: body.contact_phone || null
      }
      created.tenantId = newTenantId
      const { data: newTenant, error: tenantError } = await supabase
        .from('tenants')
        .insert(tenantInsert)
        .select()
        .single()
      if (isSignupCapError(tenantError)) {
        return await fail('tenant (hourly cap)', tenantError, { statusCode: 429, reason: 'rate_limited', error: 'Estamos recibiendo muchos registros. Probá de nuevo en un rato.' })
      }
      if (isUniqueViolation(tenantError)) {
        return await fail('tenant (slug taken)', tenantError, { statusCode: 409, reason: 'slug_taken', error: 'Ese enlace ya está en uso. Elegí otro.' })
      }
      if (tenantError || !newTenant) return await fail('tenant', tenantError)

      // 3. Create owner profile
      const profileInsert = {
        tenant_id: newTenantId,
        user_id: created.userId,
        role: 'owner' as const,
        display_name: body.owner_name,
        ...(setup ? { works_as_barber: setup.owner_mode !== 'manager', earning_mode: setup.owner_mode === 'barber_owner100' ? 'owner_100' : 'tenant_rules' } : {}),
        is_active: true
      }
      const { error: profileError } = await supabase.from('profiles').insert(profileInsert)
      if (profileError) return await fail('profile', profileError)

      // 4. Create only the new tenant's selected services (legacy: default services)
      const servicesInsert = (setup?.services ?? defaultServices).map(service => ({
        tenant_id: newTenantId,
        name: service.name,
        base_price: service.base_price,
        duration_min: service.duration_min,
        is_active: true
      }))
      const { error: servicesError } = await supabase.from('services_catalog').insert(servicesInsert)
      if (servicesError) return await fail('services', servicesError)

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          tenant_id: newTenantId,
          slug: body.slug,
          owner_email: body.owner_email,
          email_verification: requireEmailVerification() ? 'pending' : 'not_required',
          success: true
        }),
      }
    } catch (stepError: unknown) {
      return await fail('unexpected exception', stepError)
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

