import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { homePathFor, useAuth } from '../hooks/useAuth'
import { AppSplash } from '../components/AppSplash'
import { useTenantStore } from '../stores/tenantStore'
import { supabase } from '../config/supabase'
import { ownerSetupPath } from '../utils/ownerSetup'
import { isEmailNotConfirmed, resendConfirmation } from '../utils/emailVerification'
import './login.css'

export function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [tenantName, setTenantName] = useState<string | null>(null)
  const { signIn } = useAuth()
  const { profile, tenant, authStatus, authError } = useTenantStore()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()

  useEffect(() => {
    const tenantSlug = searchParams.get('tenant')
    if (tenantSlug) {
      // RPC en lugar de query directa: la migración 020 cerró el SELECT
      // anónimo sobre tenants; esta función expone SOLO el nombre.
      supabase
        .rpc('get_tenant_login_name', { p_slug: tenantSlug })
        .then(({ data }: { data: string | null }) => {
          if (data) setTenantName(data)
        })
    }
  }, [searchParams])

  const setupRequested = searchParams.get('setup') === '1'
  const requestedSlug = searchParams.get('tenant')
  useEffect(() => {
    if (!profile) return
    // Only the explicit registration-success link can request onboarding.
    // Wait for the matching tenant; ordinary logins keep their original route.
    if (setupRequested && authStatus !== 'ready') return
    navigate(ownerSetupPath(profile, tenant, requestedSlug, setupRequested) ?? homePathFor(profile), { replace: true })
  }, [profile, tenant, authStatus, requestedSlug, setupRequested, navigate])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsLoading(true)
    setError(null)
    setUnconfirmed(false)

    try {
      await signIn(email, password)
    } catch (err) {
      if (isEmailNotConfirmed(err)) {
        setUnconfirmed(true)
        setError('Todavía no confirmaste tu correo. Abrí el enlace que te enviamos o pedí uno nuevo.')
        return
      }
      setError(err instanceof Error ? err.message : 'Error al iniciar sesión')
    } finally {
      setIsLoading(false)
    }
  }

  // A stored session is being restored (or failed to load): never show the
  // form then, or barbers type their password again for nothing.
  if (authStatus === 'error' && !isLoading) return <AppSplash error={authError} />
  if (profile || (authStatus === 'checking' && !isLoading)) return <AppSplash />

  return (
    <main className="login" style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#F4F5F7', padding: '20px' }}>
      <div style={{ width: 'min(90vw, 400px)', maxWidth: '400px' }}>
        <div style={{ background: '#fff', border: '0.5px solid #e0e0e0', borderRadius: '12px', boxShadow: '0 4px 24px rgba(0,0,0,0.06)', padding: '32px' }}>
          <div style={{ marginBottom: '32px', textAlign: 'center' }}>
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '24px' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '10px', fontFamily: 'Syne, sans-serif', fontWeight: 700, fontSize: '20px', color: '#0F172A' }}>
                <img src="/landing/logo.webp" width="40" height="40" alt="" />
                Barberos
              </span>
            </div>

            {tenantName ? (
              <>
                <h1 style={{ fontSize: '24px', fontFamily: 'Syne, sans-serif', fontWeight: 700, color: '#0F172A', marginBottom: '8px' }}>
                  {tenantName}
                </h1>
                <p style={{ color: '#526079' }}>Ingresá a tu cuenta</p>
              </>
            ) : (
              <>
                <h1 style={{ fontSize: '24px', fontFamily: 'Syne, sans-serif', fontWeight: 700, color: '#0F172A', marginBottom: '8px' }}>
                  Ingresá a tu cuenta
                </h1>
                <p style={{ color: '#526079' }}>Usá el email y la contraseña de tu usuario.</p>
              </>
            )}
          </div>

          <form onSubmit={handleSubmit}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              <div>
                <label
                  htmlFor="email"
                  style={{ display: 'block', fontSize: '14px', fontWeight: 500, color: '#526079', marginBottom: '12px' }}
                >
                  Email
                </label>
                <input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  style={{ width: '100%', padding: '14px 16px', background: '#f8f8f8', border: '0.5px solid #e0e0e0', borderRadius: '8px', color: '#1a1a2e', fontSize: '16px', transition: 'border-color 0.2s', height: '48px' }}
                  placeholder="tu@email.com"
                  required
                  disabled={isLoading}
                  onFocus={(e) => e.target.style.borderColor = '#2563EB'}
                  onBlur={(e) => e.target.style.borderColor = '#e0e0e0'}
                />
              </div>

              <div>
                <label
                  htmlFor="password"
                  style={{ display: 'block', fontSize: '14px', fontWeight: 500, color: '#526079', marginBottom: '12px' }}
                >
                  Contraseña
                </label>
                <input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  style={{ width: '100%', padding: '14px 16px', background: '#f8f8f8', border: '0.5px solid #e0e0e0', borderRadius: '8px', color: '#1a1a2e', fontSize: '16px', transition: 'border-color 0.2s', height: '48px' }}
                  placeholder="••••••••"
                  required
                  disabled={isLoading}
                  onFocus={(e) => e.target.style.borderColor = '#2563EB'}
                  onBlur={(e) => e.target.style.borderColor = '#e0e0e0'}
                />
              </div>

              {error && (
                <div style={{ padding: '16px', background: '#fff5f5', border: '0.5px solid #ffcccc', borderRadius: '12px' }}>
                  <p style={{ color: '#cc3333', fontSize: '14px', fontWeight: 500 }}>{error}</p>
                  {unconfirmed && (
                    <button
                      type="button"
                      data-testid="resend-confirmation"
                      onClick={async () => {
                        const slug = searchParams.get('tenant')
                        const path = slug ? `/login?tenant=${encodeURIComponent(slug)}&setup=1` : '/login'
                        setError((await resendConfirmation(email, path)).message)
                      }}
                      style={{ marginTop: '8px', padding: 0, border: 0, background: 'transparent', color: '#1d4ed8', fontSize: '14px', fontWeight: 600, cursor: 'pointer' }}
                    >
                      Reenviar correo de confirmación
                    </button>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={isLoading}
                style={{ width: '100%', padding: '14px', background: '#2563EB', color: '#fff', fontFamily: 'Syne, sans-serif', fontWeight: 700, fontSize: '16px', borderRadius: '8px', border: 'none', cursor: isLoading ? 'not-allowed' : 'pointer', opacity: isLoading ? 0.5 : 1, transition: 'opacity 0.2s', height: '52px' }}
              >
                {isLoading ? (
                  <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                    <div style={{ width: '20px', height: '20px', border: '2px solid #fff', borderTopColor: 'transparent', borderRadius: '9999px', animation: 'spin 1s linear infinite' }} />
                    Ingresando...
                  </span>
                ) : (
                  'Ingresar'
                )}
              </button>
            </div>
          </form>
        </div>

        <div style={{ marginTop: '24px', textAlign: 'center' }}>
          <p style={{ color: '#526079', fontSize: '14px' }}>
            ¿Sos dueño y todavía no tenés cuenta?{' '}
            <a href="/register" style={{ display: 'inline-block', padding: '12px 0', color: '#1D4ED8', textDecoration: 'none', fontWeight: 600 }}>
              Registrá tu barbería gratis
            </a>
          </p>
        </div>

        <div style={{ marginTop: '24px', textAlign: 'center' }}>
          <p style={{ color: '#526079', fontSize: '14px' }}>
            © {new Date().getFullYear()} Barberos · Gestión para barberías
          </p>
        </div>
      </div>
    </main>
  )
}

