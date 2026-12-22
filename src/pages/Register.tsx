import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { validateRegistrationSetup } from '../utils/registrationSetup.ts'
import type { OwnerMode, RegistrationSetup } from '../utils/registrationSetup.ts'
import { resendConfirmation } from '../utils/emailVerification'
import { LEGAL_READY, LEGAL_VERSION } from '../legal/legal'
import './register-setup.css'

type DraftService = { name: string; price: string; duration: string }
type DraftTier = { end: string; barber: string }
type Draft = {
  step: number
  name: string
  slug: string
  opening: string
  closing: string
  mode: OwnerMode | ''
  services: DraftService[]
  tiers: DraftTier[]
  confirmed: boolean
}
// Contacto de soporte (el mismo que usan las pantallas de suscripción).
const SUPPORT_WHATSAPP = 'https://wa.me/542966785213'

/** Qué guía mostrar cuando el alta no se pudo completar (P-3). */
type SignupFailure = { kind: 'email_taken' } | { kind: 'support'; reference: string }

const draftKey = 'barberos-registration-setup-v1'
const steps = ['Tu barbería', 'Servicios', 'Comisiones', 'Tu cuenta']
const emptyDraft = (): Draft => ({
  step: 0, name: '', slug: '', opening: '09:00', closing: '21:00', mode: '',
  services: [{ name: 'Corte', price: '', duration: '30' }],
  tiers: [{ end: '', barber: '50' }], confirmed: false
})

function readDraft(): Draft {
  const initial = emptyDraft()
  try {
    const saved = JSON.parse(sessionStorage.getItem(draftKey) ?? 'null') as Partial<Draft> | null
    if (!saved || typeof saved !== 'object') return initial
    const strings = (keys: string[], item: unknown): boolean =>
      typeof item === 'object' && item !== null && keys.every(key =>
        typeof (item as Record<string, unknown>)[key] === 'string')
    const services = Array.isArray(saved.services) && saved.services.length >= 1 && saved.services.length <= 50 &&
      saved.services.every(item => strings(['name', 'price', 'duration'], item))
      ? saved.services : initial.services
    const tiers = Array.isArray(saved.tiers) && saved.tiers.length >= 1 && saved.tiers.length <= 20 &&
      saved.tiers.every(item => strings(['end', 'barber'], item))
      ? saved.tiers : initial.tiers
    return {
      step: 0, // Review the restored draft before adding account credentials again.
      name: typeof saved.name === 'string' ? saved.name : '',
      slug: typeof saved.slug === 'string' ? saved.slug : '',
      opening: typeof saved.opening === 'string' ? saved.opening : initial.opening,
      closing: typeof saved.closing === 'string' ? saved.closing : initial.closing,
      mode: saved.mode === 'manager' || saved.mode === 'barber_rules' || saved.mode === 'barber_owner100' ? saved.mode : '',
      services, tiers, confirmed: false
    }
  } catch {
    return initial
  }
}

function setupFromDraft(draft: Draft): RegistrationSetup {
  let start = 1
  const rules = draft.tiers.map((tier, index) => {
    const end = index === draft.tiers.length - 1 ? null : Number(tier.end)
    const barber = tier.barber.trim() === '' ? NaN : Number(tier.barber)
    const result = { from_service: start, to_service: end, barber_pct: barber, owner_pct: 100 - barber }
    if (end !== null) start = end + 1
    return result
  })
  return {
    version: 1, opening_time: draft.opening, closing_time: draft.closing,
    owner_mode: draft.mode as OwnerMode,
    services: draft.services.map(s => ({
      name: s.name, base_price: s.price.trim() === '' ? NaN : Number(s.price),
      duration_min: s.duration.trim() === '' ? NaN : Number(s.duration)
    })),
    commission_rules: { rules, resets_daily: true }
  }
}

function businessError(draft: Draft): string | null {
  if (!draft.name.trim()) return 'Ingresá el nombre de tu barbería.'
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(draft.slug)) return 'Revisá el enlace: solo letras, números y guiones entre palabras.'
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.opening) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.closing) || draft.opening === draft.closing)
    return 'Elegí horarios de apertura y cierre distintos.'
  if (!draft.mode) return 'Indicá si también vas a trabajar como barbero.'
  return null
}

const money = (number: number) => new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 2 }).format(number)

export function Register() {
  const navigate = useNavigate()
  const [draft, setDraft] = useState(readDraft)
  const [ownerName, setOwnerName] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [ownerEmail, setOwnerEmail] = useState('')
  const [ownerPassword, setOwnerPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [acceptTerms, setAcceptTerms] = useState(false)
  const [honeypot, setHoneypot] = useState('') // anti-bot: hidden from people
  const [error, setError] = useState<string | null>(null)
  const [failure, setFailure] = useState<SignupFailure | null>(null)
  const [busy, setBusy] = useState(false)
  const [success, setSuccess] = useState(false)
  const [verifyPending, setVerifyPending] = useState(false)
  const [verifyMessage, setVerifyMessage] = useState('')
  const confirmPath = '/login?tenant=' + encodeURIComponent(draft.slug) + '&setup=1'

  useEffect(() => {
    try {
      if (success) sessionStorage.removeItem(draftKey)
      else sessionStorage.setItem(draftKey, JSON.stringify(draft))
    } catch { /* Storage may be disabled. Registration still works. */ }
  }, [draft, success])

  const patch = (value: Partial<Draft>) => {
    setError(null)
    setFailure(null)
    setDraft(current => ({ ...current, ...value }))
  }
  const updateService = (index: number, value: Partial<DraftService>) =>
    patch({ services: draft.services.map((item, i) => i === index ? { ...item, ...value } : item), confirmed: false })
  const updateTier = (index: number, value: Partial<DraftTier>) =>
    patch({ tiers: draft.tiers.map((item, i) => i === index ? { ...item, ...value } : item), confirmed: false })
  const addTier = () => {
    if (draft.tiers.length >= 20) return
    const previousEnd = draft.tiers.length === 1 ? 0 : Number(draft.tiers[draft.tiers.length - 2].end)
    const nextEnd = Number.isInteger(previousEnd) && previousEnd >= 0 && previousEnd < 9999 ? previousEnd + 1 : 1
    patch({
      tiers: [...draft.tiers.slice(0, -1), { ...draft.tiers[draft.tiers.length - 1], end: String(nextEnd) }, { end: '', barber: '50' }],
      confirmed: false
    })
  }
  const removeTier = (index: number) => {
    const rows = draft.tiers.filter((_, i) => i !== index)
    patch({ tiers: rows.map((row, i) => i === rows.length - 1 ? { ...row, end: '' } : row), confirmed: false })
  }

  const next = () => {
    const firstError = businessError(draft)
    if (firstError) { setError(firstError); return }
    if (draft.step === 1) {
      // Validate only the service fields at this step, independently of unfinished rules.
      const result = validateRegistrationSetup({ ...setupFromDraft(draft), commission_rules: {
        resets_daily: true, rules: [{ from_service: 1, to_service: null, barber_pct: 50, owner_pct: 50 }] } })
      if (!result.ok) { setError(result.error); return }
    }
    if (draft.step === 2) {
      const result = validateRegistrationSetup(setupFromDraft(draft))
      if (!result.ok) { setError(result.error); return }
      if (!draft.confirmed) { setError('Confirmá que revisaste los precios y el reparto de comisiones.'); return }
    }
    patch({ step: Math.min(3, draft.step + 1) })
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    if (draft.step !== 3) { next(); return }
    const firstError = businessError(draft)
    if (firstError) { patch({ step: 0 }); setError(firstError); return }
    const result = validateRegistrationSetup(setupFromDraft(draft))
    if (!result.ok || !draft.confirmed) {
      patch({ step: 1 })
      setError(result.ok ? 'Revisá y confirmá las comisiones.' : result.error)
      return
    }
    if (!ownerName.trim() || contactPhone.trim().length < 8 || !/^\S+@\S+\.\S+$/.test(ownerEmail.trim())) {
      setError('Completá tu nombre, teléfono y correo electrónico válidos.'); return
    }
    if (ownerPassword.length < 8 || ownerPassword !== confirmPassword) {
      setError('Las contraseñas deben coincidir y tener al menos 8 caracteres.'); return
    }
    if (LEGAL_READY && !acceptTerms) { setError('Debés aceptar los términos y condiciones y la política de privacidad.'); return }
    setError(null)
    setFailure(null)
    setBusy(true)
    try {
      const response = await fetch('/.netlify/functions/create-tenant', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          barberia_name: draft.name.trim(), slug: draft.slug, owner_name: ownerName.trim(),
          owner_email: ownerEmail.trim(), owner_password: ownerPassword, contact_phone: contactPhone.trim(),
          setup: result.value, website: honeypot,
          ...(LEGAL_READY ? { accept_terms: acceptTerms, terms_version: LEGAL_VERSION } : {})
        })
      })
      const data = await response.json() as { error?: string; success?: boolean; email_verification?: string; reason?: string; reference?: string }
      if (!response.ok || data.success !== true) {
        // P-3: cada negativa trae su motivo. Los datos cargados se conservan.
        const slugTaken = data.reason === 'slug_taken' || (response.status === 409 && !data.reason && /slug|enlace/i.test(data.error ?? ''))
        if (slugTaken) {
          patch({ step: 0 })
          setError('Ese enlace ya está en uso. Elegí otro.')
          return
        }
        if (data.reason === 'email_taken' || response.status === 409) {
          setError(data.error || 'Ya hay una cuenta con este correo.')
          setFailure({ kind: 'email_taken' })
          return
        }
        if (data.reference) {
          setError(data.error || 'No pudimos confirmar si tu barbería se creó. Escribinos a soporte con este código.')
          setFailure({ kind: 'support', reference: data.reference })
          return
        }
        throw new Error(data.error || 'No pudimos crear tu barbería. Probá de nuevo.')
      }
      setOwnerPassword('')
      setConfirmPassword('')
      // P-6: la barbería ya está creada. El éxito se muestra enseguida y el correo
      // de confirmación se manda después: si el envío tarda o falla, no se pierde
      // la confirmación del alta y queda el botón para reenviarlo.
      const pending = data.email_verification === 'pending'
      setVerifyPending(pending)
      setSuccess(true)
      if (pending) void sendConfirmation()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ocurrió un error. Probá nuevamente.')
    } finally {
      setBusy(false)
    }
  }

  async function sendConfirmation() {
    setVerifyMessage('Estamos enviando el correo de confirmación…')
    setVerifyMessage((await resendConfirmation(ownerEmail, confirmPath)).message)
  }

  if (success) return (
    <main className="reg-setup">
      <article className="reg-shell">
        <div className="reg-brand"><img className="reg-logo" src="/barberos-brand.jpg" alt="" /> Barberos</div>
        <div className="reg-done" aria-hidden="true">✓</div>
        <h1>¡Tu barbería está lista!</h1>
        {verifyPending && (
          <div className="reg-info" data-testid="email-verification-pending" role="status">
            <strong>Confirmá tu correo para ingresar</strong>
            <p>{verifyMessage}</p>
            <button type="button" className="reg-text-button" onClick={() => void sendConfirmation()}>Reenviar correo</button>
          </div>
        )}
        <p className="reg-intro">Tus horarios, precios y comisiones ya están configurados.</p>
        <div className="reg-info">
          <strong>Ingresá con {ownerEmail}</strong>
          <p>Tu enlace de acceso es:</p>
          <a href={'/login?tenant=' + draft.slug}>{window.location.origin}/login?tenant={draft.slug}</a>
        </div>
        <h2>Ahora, empezá a trabajar</h2>
        <ol className="reg-guide">
          <li>{draft.mode === 'manager' ? 'Entrá a Barberos y agregá a tu equipo desde la sección Barberos. Cada integrante tendrá su propio acceso.' : 'Entrá a tu panel y, desde las opciones de la cuenta, seleccioná “Ir a mi panel de barbero”. Si tenés equipo, agregalo en Barberos.'}</li>
          <li>Compartí con cada integrante el enlace de acceso a la barbería y sus credenciales por un medio privado.</li>
          <li>Para trabajar, el barbero inicia su turno, elige “Registrar cliente”, selecciona los servicios y confirma el medio de pago. Cargá únicamente atenciones reales.</li>
          <li>Consultá los resultados en el Panel en vivo y las comisiones en el historial.</li>
        </ol>
        <button type="button" className="reg-primary" onClick={() => navigate('/login?tenant=' + encodeURIComponent(draft.slug) + '&setup=1')}>Ingresar y empezar</button>
      </article>
    </main>
  )

  const title = ['Presentá tu barbería', '¿Qué servicios ofrecés?', '¿Cómo repartís las comisiones?', 'Creá tu cuenta'][draft.step]
  let tierStart = 1
  return (
    <main className="reg-setup">
      <article className="reg-shell">
        <header className="reg-header">
          <div className="reg-brand"><img className="reg-logo" src="/barberos-brand.jpg" alt="" /> Barberos</div>
          <div className="reg-progress-label">Paso {draft.step + 1} de 4</div>
        </header>
        <nav aria-label="Progreso de registro" className="reg-progress">
          {steps.map((label, index) => <div key={label} aria-current={index === draft.step ? 'step' : undefined} className={index <= draft.step ? 'reg-reached' : ''}>
            <span /><small>{label}</small>
          </div>)}
        </nav>
        <h1>{title}</h1>
        <p className="reg-intro">{[
          'Prepará el negocio a tu manera, antes de crear tu cuenta.',
          'Ingresá tus precios reales. Podrás editarlos después.',
          'Definí un porcentaje fijo o distintos tramos por cliente atendido.',
          'Revisá tu configuración y completá el alta.'
        ][draft.step]}</p>
        <form onSubmit={submit} noValidate>
          <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
            <label>Sitio web<input type="text" name="website" tabIndex={-1} autoComplete="off" value={honeypot} onChange={e => setHoneypot(e.target.value)} /></label>
          </div>
          {draft.step === 0 && <div className="reg-fields">
            <label>Nombre de tu barbería<input value={draft.name} maxLength={80} required onChange={e => {
              const name = e.target.value
              const slug = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
              patch({ name, slug })
            }} placeholder="Ej. Barbería Central" /></label>
            <label>Enlace propio<input value={draft.slug} onChange={e => patch({ slug: e.target.value.toLowerCase() })} maxLength={80} required placeholder="barberia-central" /></label>
            <div className="reg-hint">Tu equipo usará este enlace para ingresar.</div>
            <div className="reg-two">
              <label>Apertura<input type="time" value={draft.opening} onChange={e => patch({ opening: e.target.value })} required /></label>
              <label>Cierre<input type="time" value={draft.closing} onChange={e => patch({ closing: e.target.value })} required /></label>
            </div>
            <fieldset><legend>¿Vos también cortás?</legend>
              {([
                ['manager', 'No, solo administro', 'Los servicios los hacen tus barberos.'],
                ['barber_owner100', 'Sí, y lo que corto es todo mío', 'Tus cortes no llevan comisión: te queda el 100%.'],
                ['barber_rules', 'Sí, y cobro comisión como un barbero más', 'Cada corte tuyo se reparte entre vos y la barbería, con los mismos porcentajes que tu equipo.']
              ] as const).map(([value, name, hint]) => <label className="reg-choice" key={value}>
                <input type="radio" name="owner_mode" checked={draft.mode === value} onChange={() => patch({ mode: value })} />
                <span><strong>{name}</strong><small>{hint}</small></span>
              </label>)}
              <p className="reg-hint">Si después cambia, lo ajustás desde Barberos en tu panel.</p>
            </fieldset>
          </div>}
          {draft.step === 1 && <div className="reg-fields">
            {draft.services.map((s, i) => <section className="reg-item" key={i}>
              <div className="reg-item-heading"><strong>Servicio {i+1}</strong>{draft.services.length > 1 && <button type="button" className="reg-text-button" onClick={() => patch({ services: draft.services.filter((_, index) => index !== i), confirmed: false })}>Quitar</button>}</div>
              <label>Nombre<input value={s.name} onChange={e => updateService(i, { name: e.target.value })} maxLength={80} required /></label>
              <div className="reg-two">
                <label>Precio en pesos ($)<input type="number" min="0.01" step="0.01" inputMode="decimal" placeholder="Ej. 12000" value={s.price} onChange={e => updateService(i, { price: e.target.value })} required /></label>
                <label>Duración (min)<input type="number" min="1" max="720" inputMode="numeric" value={s.duration} onChange={e => updateService(i, { duration: e.target.value })} required /></label>
              </div>
            </section>)}
            <button type="button" className="reg-outline" disabled={draft.services.length >= 50} onClick={() => patch({ services: [...draft.services, { name: '', price: '', duration: '30' }], confirmed: false })}>+ Agregar servicio</button>
            <p className="reg-hint">Las bebidas, ceras y otros productos se cargan después desde tu panel; no cambian el tramo de comisión.</p>
          </div>}
          {draft.step === 2 && <div className="reg-fields">
            <p className="reg-info">La comisión se aplica a cada visita con servicios, no a la cantidad de servicios del mismo cliente. Las ventas de solo productos no avanzan el tramo. El conteo sigue el turno de trabajo.</p>
            {draft.tiers.map((tier, i) => {
              const from = tierStart
              const last = i === draft.tiers.length - 1
              if (!last) tierStart = Number(tier.end) + 1
              const percentage = tier.barber.trim() ? Number(tier.barber) : NaN
              return <section key={i} className="reg-item">
                <div className="reg-item-heading"><strong>Desde el cliente {Number.isInteger(from) && from > 0 ? from : '—'}</strong>{draft.tiers.length > 1 && <button className="reg-text-button" type="button" onClick={() => removeTier(i)}>Quitar</button>}</div>
                {!last ? <label>Hasta el cliente<input type="number" min={from > 0 ? from : 1} max="9999" inputMode="numeric" value={tier.end} onChange={e => updateTier(i, { end: e.target.value })} required /></label> : <small>En adelante, sin límite</small>}
                <div className="reg-two">
                  <label>Barbero (%)<input type="number" min="0" max="100" inputMode="numeric" value={tier.barber} onChange={e => updateTier(i, { barber: e.target.value })} required /></label>
                  <label>Dueño (%)<output className="reg-output">{Number.isInteger(percentage) && percentage >= 0 && percentage <= 100 ? 100 - percentage : '—'}</output></label>
                </div>
                {Number.isInteger(percentage) && percentage >= 0 && percentage <= 100 && <div className="reg-split" aria-hidden="true"><span style={{ width: percentage + '%' }} /></div>}
              </section>
            })}
            <button className="reg-outline" type="button" disabled={draft.tiers.length >= 20} onClick={addTier}>+ Agregar tramo</button>
            {draft.tiers.length > 1 && <button className="reg-text-button" type="button" onClick={() => patch({ tiers: [{ end: '', barber: draft.tiers[0].barber }], confirmed: false })}>Usar un porcentaje fijo</button>}
            <label className="reg-check"><input type="checkbox" checked={draft.confirmed} onChange={e => patch({ confirmed: e.target.checked })} /> <span>Confirmo que los precios y las comisiones coinciden con mi negocio.</span></label>
          </div>}
          {draft.step === 3 && <div className="reg-fields">
            <div className="reg-info">
              <strong>{draft.name}</strong>
              <p>{draft.opening} a {draft.closing} · {draft.services.length} servicio(s) · {draft.tiers.length} tramo(s)</p>
              <ul>{draft.services.map((s,i) => <li key={i}>{s.name}: {money(Number(s.price))}</li>)}</ul>
              <p><strong>Tu función:</strong> {draft.mode === 'manager' ? 'Solo administración' : draft.mode === 'barber_rules' ? 'Barbero con reglas generales' : 'Barbero: 100% de sus propios servicios'}</p>
              <p><strong>Comisiones:</strong></p>
              <ul>{setupFromDraft(draft).commission_rules.rules.map(rule => <li key={rule.from_service}>Cliente {rule.from_service}{rule.to_service === null ? ' en adelante' : rule.to_service === rule.from_service ? '' : ' a ' + rule.to_service}: {rule.barber_pct}% barbero / {rule.owner_pct}% dueño</li>)}</ul>
              <p>Los cambios se guardan al crear la barbería. No se registra ninguna venta de ejemplo.</p>
              <button type="button" className="reg-text-button" disabled={busy} onClick={() => patch({ step: 1 })}>Revisar precios y comisiones</button>
            </div>
            <label>Tu nombre completo<input value={ownerName} onChange={e => setOwnerName(e.target.value)} autoComplete="name" required disabled={busy} /></label>
            <label>Teléfono de contacto<input type="tel" autoComplete="tel" value={contactPhone} onChange={e => setContactPhone(e.target.value)} required disabled={busy} /></label>
            <label>Correo electrónico<input type="email" value={ownerEmail} onChange={e => setOwnerEmail(e.target.value)} autoComplete="email" required disabled={busy} /></label>
            <label>Contraseña (mínimo 8 caracteres)<input type="password" value={ownerPassword} onChange={e => setOwnerPassword(e.target.value)} autoComplete="new-password" minLength={8} required disabled={busy} /></label>
            <label>Confirmar contraseña<input type="password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} autoComplete="new-password" minLength={8} required disabled={busy} /></label>
            {LEGAL_READY && (
              <label className="reg-check"><input type="checkbox" checked={acceptTerms} onChange={e => setAcceptTerms(e.target.checked)} disabled={busy} /><span>Acepto los <a href="/terminos" target="_blank" rel="noopener noreferrer">términos y condiciones</a> y la <a href="/privacidad" target="_blank" rel="noopener noreferrer">política de privacidad</a>.</span></label>
            )}
          </div>}
          {error && <p className="reg-error" role="alert">{error}</p>}
          {failure?.kind === 'email_taken' && <p className="reg-help" data-testid="signup-email-taken">
            <a href="/login">Ir al ingreso</a>{' · '}
            <a href={SUPPORT_WHATSAPP} target="_blank" rel="noopener noreferrer">Escribir a soporte</a>
          </p>}
          {failure?.kind === 'support' && <div className="reg-help" data-testid="signup-support">
            <p>Código para soporte: <strong data-testid="signup-reference">{failure.reference}</strong></p>
            <a href={`${SUPPORT_WHATSAPP}?text=${encodeURIComponent('Hola, mi alta en Barberos no se completó. Código: ' + failure.reference)}`} target="_blank" rel="noopener noreferrer">Escribir a soporte por WhatsApp</a>
          </div>}
          <div className="reg-actions">
            <button className="reg-primary" type="submit" disabled={busy}>{draft.step === 3 ? busy ? 'Creando tu barbería…' : 'Crear mi barbería' : 'Continuar'}</button>
            {draft.step > 0 && <button type="button" className="reg-outline" onClick={() => patch({ step: draft.step - 1 })} disabled={busy}>Atrás</button>}
          </div>
        </form>
        <footer>¿Ya tenés una barbería? <a href="/login">Ingresá</a></footer>
      </article>
    </main>
  )
}

