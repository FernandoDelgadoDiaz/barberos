import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../config/supabase'
import { useTenantStore } from '../../stores/tenantStore'
import { ownerSetupProgress, readOwnerSetupCounts } from '../../utils/ownerSetup'
import type { SetupCounts } from '../../utils/ownerSetup'
import './owner-setup.css'

type LoadState = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; counts: SetupCounts }

function SetupGuide({ tenantId, slug, ownerWorks }: { tenantId: string; slug: string; ownerWorks: boolean }) {
  const [state, setState] = useState<LoadState>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [copyMessage, setCopyMessage] = useState('')
  const accessUrl = new URL('/login', window.location.origin)
  accessUrl.searchParams.set('tenant', slug)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    const timer = window.setTimeout(() => {
      controller.abort()
      if (active) setState({ kind: 'error' })
    }, 12000)
    void readOwnerSetupCounts(supabase, tenantId, controller.signal).then(
      counts => { if (active && !controller.signal.aborted) setState({ kind: 'ready', counts }) },
      () => { if (active) setState({ kind: 'error' }) },
    ).finally(() => window.clearTimeout(timer))
    return () => {
      active = false
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [tenantId, attempt])

  const refresh = () => { setState({ kind: 'loading' }); setAttempt(current => current + 1) }
  const copyAccess = async () => {
    try {
      await navigator.clipboard.writeText(accessUrl.toString())
      setCopyMessage('Enlace copiado.')
    } catch {
      setCopyMessage('No se pudo copiar. Seleccioná el enlace para copiarlo manualmente.')
    }
  }

  const counts = state.kind === 'ready' ? state.counts : null
  const progress = counts ? ownerSetupProgress(counts, ownerWorks) : null
  const steps = [
    {
      id: 'services',
      title: 'Revisá tus servicios',
      description: 'Comprobá que los cortes, la barba y otros servicios tengan sus precios reales.',
      status: progress?.servicesReady ? 'done' : 'pending',
      detail: counts ? `${counts.services} servicio(s) activo(s)` : '',
      to: '/owner/services',
      action: 'Ver servicios',
    },
    {
      id: 'team',
      title: 'Prepará tu equipo',
      description: ownerWorks
        ? 'Tu cuenta ya puede trabajar como barbero. Si tenés colaboradores, creá un acceso para cada uno.'
        : 'En Barberos, elegí “Agregar barbero”, completá sus datos y creá un acceso para cada integrante.',
      status: progress?.teamReady ? 'done' : 'pending',
      detail: counts ? `${counts.barbers} barbero(s) activo(s)${ownerWorks ? ' · vos también atendés' : ''}` : '',
      to: '/owner/barbers',
      action: ownerWorks || progress?.teamReady ? 'Administrar equipo' : 'Agregar barberos',
    },
    {
      id: 'products',
      title: 'Agregá tus productos',
      description: 'Si vendés ceras, bebidas u otros productos, agregalos en Servicios seleccionando el tipo Producto. Podés hacerlo más adelante.',
      status: counts && counts.products > 0 ? 'done' : 'optional',
      detail: counts ? `${counts.products} producto(s) activo(s)` : '',
      to: '/owner/services',
      action: 'Cargar productos',
    },
    {
      id: 'attention',
      title: 'Registrá tu primera atención',
      description: 'Desde el panel de barbero: iniciá el turno, tocá “Registrar cliente”, elegí los servicios, el medio de pago y confirmá. Solo registrá atenciones reales.',
      status: progress?.attentionReady ? 'done' : 'pending',
      detail: progress?.attentionReady ? 'Ya hay una atención de servicio completada.' : 'Las ventas aparecerán en tu Panel en vivo.',
      to: ownerWorks ? '/barber/dashboard' : '/owner/live',
      action: ownerWorks ? 'Ir a mi panel de barbero' : 'Ver panel en vivo',
    },
  ]

  return (
    <main className="owner-setup" data-testid="owner-setup">
      <header className="owner-setup-header">
        <Link to="/owner/live" className="owner-setup-back">‹ Volver al panel</Link>
        <h1>Primeros pasos</h1>
        <p>Prepará tu barbería para empezar a trabajar. Los cambios se realizan desde tus pantallas habituales.</p>
      </header>
      <section className="owner-setup-progress" aria-label="Progreso de configuración">
        {state.kind === 'loading' && <p role="status">Comprobando tu configuración…</p>}
        {state.kind === 'error' && <div role="alert">
          <strong>No pudimos comprobar el progreso.</strong>
          <p>Revisá tu conexión. Podés seguir usando tu barbería normalmente.</p>
        </div>}
        {progress && <>
          <div className="owner-setup-progress-heading">
            <h2>{progress.completed === progress.total ? '¡Ya estás trabajando!' : 'Tu progreso'}</h2>
            <strong>{progress.completed} de {progress.total}</strong>
          </div>
          <progress value={progress.completed} max={progress.total} aria-label="Pasos esenciales completados" />
          <p>{progress.completed === progress.total ? 'Completaste los pasos esenciales. Podés volver a esta guía cuando lo necesites.' : 'Los productos son opcionales y no frenan el inicio de tu barbería.'}</p>
        </>}
        <button type="button" className="owner-setup-secondary" onClick={refresh} disabled={state.kind === 'loading'}>
          {state.kind === 'error' ? 'Reintentar' : 'Actualizar progreso'}
        </button>
      </section>
      <ol className="owner-setup-steps">
        {steps.map((step, i) => <li key={step.id} className="owner-setup-step">
          <div className={'owner-setup-marker' + (counts && step.status === 'done' ? ' owner-setup-marker-done' : '')} aria-hidden="true">
            {counts && step.status === 'done' ? '✓' : i + 1}
          </div>
          <div className="owner-setup-step-body">
            <div className="owner-setup-step-heading">
              <h2>{step.title}</h2>
              <span className={'owner-setup-status' + (counts && step.status === 'done' ? ' owner-setup-status-done' : '')}>
                {counts ? step.status === 'done' ? 'Listo' : step.status === 'optional' ? 'Opcional' : 'Pendiente' : step.id === 'products' ? 'Opcional' : 'Sin comprobar'}
              </span>
            </div>
            <p>{step.description}</p>
            {counts && <p className="owner-setup-detail">{step.detail}</p>}
            <Link className="owner-setup-action" to={step.to}>{step.action} <span aria-hidden="true">›</span></Link>
          </div>
        </li>)}
      </ol>
      <section className="owner-setup-share">
        <h2>El acceso de tu equipo</h2>
        <p>Compartí este enlace. Cada barbero inicia sesión con su propio correo y contraseña.</p>
        <a href={accessUrl.toString()} className="owner-setup-url">{accessUrl.toString()}</a>
        <button className="owner-setup-secondary" type="button" onClick={() => void copyAccess()}>Copiar enlace</button>
        {copyMessage && <p role="status">{copyMessage}</p>}
      </section>
      <Link to="/owner/live" className="owner-setup-primary">Ir al panel en vivo</Link>
      <p className="owner-setup-note">Podés volver desde Configuración → Primeros pasos.</p>
    </main>
  )
}

export function OwnerSetup() {
  const { tenant, profile } = useTenantStore()
  if (!tenant || !profile || profile.role !== 'owner' || profile.tenant_id !== tenant.id) {
    return <main className="owner-setup"><p role="status">No se pudo identificar tu barbería.</p><Link to="/owner/live">Volver al panel</Link></main>
  }
  return <SetupGuide key={`${tenant.id}:${profile.id}`} tenantId={tenant.id} slug={tenant.slug}
    ownerWorks={profile.works_as_barber === true && profile.is_active === true} />
}
