import { useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { COMMERCIAL } from '../config/commercial'
import { LEGAL_READY } from '../legal/legal'
import './landing.css'

const SUPPORT_WHATSAPP = 'https://wa.me/542966785213'
const pesos = (n: number) => '$' + Math.round(n).toLocaleString('es-AR')

// ── Íconos: un solo trazo y tamaño para toda la página ───────────────────────
const ICONS = {
  billing: <><path d="M4 19V5M4 19h16" /><path d="M8 15v-3M12 15V8M16 15v-5" /></>,
  split: <><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5V12l6 6" /></>,
  rules: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  box: <><path d="M4 8l8-4 8 4v8l-8 4-8-4V8z" /><path d="M4 8l8 4 8-4M12 12v8" /></>,
  phone: <><rect x="7" y="3" width="10" height="18" rx="2.5" /><path d="M11 17.5h2" /></>,
  undo: <><path d="M4 9h10a5.5 5.5 0 0 1 0 11H9" /><path d="M8 5L4 9l4 4" /></>,
  scissors: <><circle cx="6.5" cy="7" r="2.5" /><circle cx="6.5" cy="17" r="2.5" /><path d="M20 5L8.6 15.4M20 19L8.6 8.6" /></>,
  wallet: <><rect x="3.5" y="6" width="17" height="13" rx="2.5" /><path d="M3.5 10h17M15.5 14.5h1.5" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
} satisfies Record<string, ReactNode>

function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg className="lp-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  )
}

function Brand() {
  return (
    <span className="lp-brand">
      <img src="/landing/logo.webp" width="36" height="36" alt="" />
      Barberos
    </span>
  )
}

/** Cinta del logo a gran escala: la misma pieza plegada en tres tramos. */
function Ribbon() {
  return <div className="lp-ribbon" aria-hidden="true"><i /><i /><i /></div>
}

function Phone({ shot, alt, eager = false }: { shot: string; alt: string; eager?: boolean }) {
  return (
    <div className="lp-phone">
      <img src={`/landing/${shot}.webp`} width="640" height="1385" alt={alt} loading={eager ? 'eager' : 'lazy'} fetchPriority={eager ? 'high' : 'auto'} decoding="async" />
    </div>
  )
}

const SCREENS = [
  { shot: 'barbero-registrar', title: 'Registrar un cliente', text: 'El barbero elige servicios, medio de pago, propina y productos.', alt: 'Pantalla del barbero para elegir qué servicios hizo, con el precio de cada uno' },
  { shot: 'dueno-inicio', title: 'El día, en vivo', text: 'Cada atención que carga tu equipo aparece en tu panel.', alt: 'Panel del dueño con la facturación de hoy, los servicios, su parte y la actividad de cada barbero' },
  { shot: 'dueno-historial', title: 'La semana y el mes', text: 'Ingresos por día y cuánto entró en efectivo y por transferencia.', alt: 'Historial semanal con ingresos, ganancia neta y un gráfico de ingresos por día' },
  { shot: 'dueno-metricas', title: 'Cómo viene el negocio', text: 'Tu día récord, la hora pico y los gastos del mes.', alt: 'Métricas del negocio con facturación total, servicios, gastos del mes y día récord' },
]

const OWNER_BENEFITS: { icon: keyof typeof ICONS; title: string; text: string }[] = [
  { icon: 'billing', title: 'Cuánto facturaste', text: 'El total del día, la semana y el mes, separado en efectivo y transferencia.' },
  { icon: 'split', title: 'Cuánto le toca a cada uno', text: 'La parte de cada barbero se calcula cuando registra la atención.' },
  { icon: 'rules', title: 'Comisiones con tus reglas', text: 'Un porcentaje fijo o distintos tramos según los clientes que atendió.' },
  { icon: 'box', title: 'Gastos y productos', text: 'Cargá los insumos del día y las ventas de ceras, bebidas o lo que ofrezcas.' },
  { icon: 'phone', title: 'El local, desde donde estés', text: 'Entrás con tu usuario desde cualquier celular o computadora con internet.' },
  { icon: 'undo', title: 'Menos errores al liquidar', text: 'Si una atención se cargó mal, la anulás y las comisiones se recalculan.' },
]

const BARBER_BENEFITS: { icon: keyof typeof ICONS; title: string; text: string }[] = [
  { icon: 'scissors', title: 'Registra sus servicios', text: 'En el momento, desde su propio celular.' },
  { icon: 'wallet', title: 'Ve cuánto lleva ganado', text: 'En el turno y en lo que va del mes.' },
  { icon: 'check', title: 'Conoce sus comisiones', text: 'Ya calculadas con las reglas que vos definiste.' },
  { icon: 'clock', title: 'Cierra el día con todo claro', text: 'Su resumen queda guardado, sin cuentas de memoria.' },
]

const STEPS = [
  { shot: 'registro-barberia', title: 'Creá tu barbería', text: 'Nombre, horarios, servicios con sus precios y cómo repartís las comisiones.' },
  { shot: 'dueno-barberos', title: 'Sumá a tu equipo', text: 'Cada barbero entra con su propio usuario. Si también cortás, te incluís vos.' },
  { shot: 'barbero-registrar', title: 'Registren la primera atención', text: 'El barbero abre su turno, elige el servicio y confirma cómo pagó el cliente.' },
  { shot: 'liquidacion', title: 'Mirá el resultado', text: 'El cobro, la comisión y tu parte ya están en el panel.' },
]

const FAQ: { q: string; a: ReactNode }[] = [
  { q: '¿Cuánto cuesta?', a: COMMERCIAL.confirmed
    ? `${pesos(COMMERCIAL.monthlyPriceArs)} por mes por barbería, después de ${COMMERCIAL.trialDays} días de prueba sin cargo. No te pedimos tarjeta para empezar.`
    : 'Crear tu barbería y probarla es gratis, y no te pedimos tarjeta. Cuando termina la prueba, la app te muestra el precio mensual antes de pagar y ahí decidís si seguís.' },
  { q: '¿Tengo que instalar algo?', a: 'No. Barberos se abre en el navegador del celular o de la computadora. Si querés, lo agregás a la pantalla de inicio y lo usás como una app más. Necesitás conexión a internet.' },
  { q: 'Yo también corto. ¿Me sirve?', a: 'Sí. Al registrarte elegís si solo administrás, si tus servicios usan las mismas reglas que el equipo o si te queda el 100 % de lo que hacés vos.' },
  { q: '¿Puedo cambiar las comisiones más adelante?', a: 'Sí, desde Configuración. Cambiar las reglas no modifica por sí solo lo que ya registraste. Si anulás una atención, las siguientes de ese barbero en ese turno se recalculan con las reglas vigentes.' },
  { q: '¿Qué pasa si un barbero carga algo mal?', a: 'Te avisa y vos anulás esa atención desde el Historial. Las comisiones siguientes de ese turno se recalculan y queda registrado quién la anuló y cuándo.' },
  { q: '¿Qué ve cada barbero?', a: 'Su pantalla muestra sus atenciones, su turno y su ganancia. El panel del negocio, con la facturación y tu parte, es para el dueño.' },
  { q: '¿Tiene turnos online o cobra con tarjeta?', a: 'No. Barberos se ocupa de lo que pasa cuando el cliente se sienta: registrar la atención, el medio de pago, la comisión y el cierre. Si hoy tomás turnos por WhatsApp o con otra agenda, podés seguir igual.' },
]

function Slider({ id, label, value, min, max, step, display, onChange }: { id: string; label: string; value: number; min: number; max: number; step: number; display: string; onChange: (n: number) => void }) {
  return (
    <div className="lp-slider">
      <label htmlFor={id}>{label}</label>
      <output htmlFor={id}>{display}</output>
      <input id={id} type="range" min={min} max={max} step={step} value={value} aria-valuetext={display} onChange={e => onChange(Number(e.target.value))}
        style={{ '--fill': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} />
    </div>
  )
}

/** Cuenta de ejemplo con los números del visitante. No usa ni guarda datos. */
function SplitExample() {
  const [clients, setClients] = useState(10)
  const [price, setPrice] = useState(14000)
  const [pct, setPct] = useState(50)
  const total = clients * price
  const barber = (total * pct) / 100
  return (
    <div className="lp-split" data-testid="split-example">
      <div className="lp-split-inputs">
        <Slider id="lp-clients" label="Clientes que atendió" value={clients} min={1} max={25} step={1} display={String(clients)} onChange={setClients} />
        <Slider id="lp-price" label="Precio de cada servicio" value={price} min={5000} max={40000} step={500} display={pesos(price)} onChange={setPrice} />
        <Slider id="lp-pct" label="Porcentaje del barbero" value={pct} min={0} max={100} step={5} display={`${pct} %`} onChange={setPct} />
      </div>
      <div className="lp-split-result" aria-live="polite">
        <p>Total cobrado<strong data-testid="split-total">{pesos(total)}</strong></p>
        <div className="lp-split-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></div>
        <div className="lp-split-parts">
          <p><b className="is-barber" />Para el barbero<strong data-testid="split-barber">{pesos(barber)}</strong></p>
          <p><b />Para la barbería<strong data-testid="split-owner">{pesos(total - barber)}</strong></p>
        </div>
      </div>
    </div>
  )
}

export default function Landing() {
  const trial = COMMERCIAL.confirmed ? `${COMMERCIAL.trialDays} días gratis, sin tarjeta.` : 'Gratis y sin tarjeta para empezar.'
  return (
    <div className="lp">
      <a className="lp-skip" href="#contenido">Ir al contenido</a>

      <header className="lp-header">
        <div className="lp-wrap">
          <a href="/" aria-label="Barberos, inicio"><Brand /></a>
          <nav aria-label="Secciones">
            <a href="#producto">Producto</a>
            <a href="#como-funciona">Cómo funciona</a>
            {COMMERCIAL.confirmed && <a href="#precio">Precio</a>}
            <a href="#preguntas">Preguntas</a>
          </nav>
          <div className="lp-header-actions">
            <Link className="lp-login" to="/login">Ingresar</Link>
            <Link className="lp-btn lp-btn-small" to="/register">Probar gratis</Link>
          </div>
        </div>
      </header>

      <main id="contenido">
        <section className="lp-hero">
          <div className="lp-hero-text">
            <h1>Tu barbería bajo control. <span>Estés donde estés.</span></h1>
            <p>Registrá cada atención, calculá las comisiones automáticamente y conocé cuánto te corresponde al final del día. Todo desde tu celular.</p>
            <div className="lp-cta">
              <Link className="lp-btn" to="/register">Probar gratis</Link>
              <a className="lp-btn lp-btn-ghost" href="#como-funciona">Ver cómo funciona</a>
            </div>
            <small>{trial}</small>
          </div>
          <div className="lp-hero-stage">
            <Ribbon />
            <Phone eager shot="dueno-inicio" alt="Panel de inicio del dueño en Barberos: facturación de hoy, servicios, parte del dueño y actividad por barbero" />
          </div>
        </section>

        <section className="lp-busy">
          <img src="/landing/foto-local-1600.webp" srcSet="/landing/foto-local-800.webp 800w, /landing/foto-local-1600.webp 1600w" sizes="(min-width:900px) 60vw, 100vw"
            width="1600" height="1067" loading="lazy" decoding="async" alt="Una barbería con varios barberos atendiendo a la vez" />
          <div className="lp-wrap">
            <div>
              <h2>Con el local lleno, nadie quiere ponerse a hacer cuentas.</h2>
              <p>Cada barbero registra lo que hizo cuando termina. Vos ves cuánto entró y cuánto le toca a cada uno, sin cuaderno y sin depender de la memoria.</p>
            </div>
          </div>
        </section>

        <section className="lp-section" id="producto">
          <div className="lp-wrap">
            <h2>Esto es lo que vas a ver cuando entres.</h2>
            <p className="lp-lead">Son pantallas reales de Barberos, con los números de una barbería de ejemplo.</p>
          </div>
          <ul className="lp-screens" tabIndex={0} aria-label="Pantallas de Barberos">
            {SCREENS.map(s => (
              <li key={s.shot}>
                <Phone shot={s.shot} alt={s.alt} />
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="lp-section lp-owner">
          <div className="lp-wrap lp-owner-grid">
            <div className="lp-owner-intro">
              <h2>Al cierre, la cuenta ya está hecha.</h2>
              <p className="lp-lead">Lo que entró, lo que le toca a cada barbero, los gastos y lo que te queda a vos. En una sola pantalla.</p>
              <figure>
                <img src="/landing/liquidacion.webp" width="716" height="600" loading="lazy" decoding="async"
                  alt="Liquidación del día de ejemplo: total $258.000, Bruno $59.800, Lautaro $37.500, Nico $35.000, insumos $18.500 y ganancia real del dueño $107.200" />
                <figcaption>Liquidación del día, tal como la ves en tu panel.</figcaption>
              </figure>
            </div>
            <ul className="lp-benefits">
              {OWNER_BENEFITS.map(b => <li key={b.title}><Icon name={b.icon} /><h3>{b.title}</h3><p>{b.text}</p></li>)}
            </ul>
          </div>
        </section>

        <section className="lp-section">
          <div className="lp-wrap lp-try">
            <div>
              <h2>Probá con tus números.</h2>
              <p className="lp-lead">Mové los valores de un barbero en un día. En Barberos esta cuenta se hace sola, con cada atención.</p>
            </div>
            <SplitExample />
          </div>
        </section>

        <section className="lp-section lp-barber">
          <div className="lp-wrap lp-barber-grid">
            <div className="lp-barber-stage">
              <img className="lp-barber-photo" src="/landing/foto-corte-900.webp" width="900" height="600" loading="lazy" decoding="async" alt="" />
              <Phone shot="barbero-turno" alt="Pantalla del barbero con su turno activo, servicios, clientes y ganancia del turno" />
            </div>
            <div>
              <h2>Tu equipo también sabe cuánto lleva ganado.</h2>
              <p className="lp-lead">Cuando los dos ven el mismo número, liquidar deja de ser una discusión.</p>
              <ul className="lp-benefits">
                {BARBER_BENEFITS.map(b => <li key={b.title}><Icon name={b.icon} /><h3>{b.title}</h3><p>{b.text}</p></li>)}
              </ul>
            </div>
          </div>
        </section>

        <section className="lp-section" id="como-funciona">
          <div className="lp-wrap">
            <h2>De cero a la primera atención.</h2>
            <p className="lp-lead">Lo configurás vos, desde el celular y sin llamar a nadie.</p>
            <ol className="lp-steps">
              {STEPS.map((s, i) => (
                <li key={s.title}>
                  <div className="lp-step-shot"><img src={`/landing/${s.shot}.webp`} width={s.shot === 'liquidacion' ? 716 : 640} height={s.shot === 'liquidacion' ? 600 : 1385} alt="" loading="lazy" decoding="async" /></div>
                  <span aria-hidden="true">{i + 1}</span>
                  <h3>{s.title}</h3>
                  <p>{s.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {COMMERCIAL.confirmed && (
          <section className="lp-section lp-price" id="precio" data-testid="landing-price">
            <div className="lp-wrap lp-price-grid">
              <div>
                <h2>Un precio por barbería. Todo incluido.</h2>
                <p className="lp-lead">Los primeros {COMMERCIAL.trialDays} días no pagás nada y no te pedimos tarjeta.</p>
              </div>
              <div className="lp-price-card">
                <p className="lp-price-value">{pesos(COMMERCIAL.monthlyPriceArs)}<span>por mes</span></p>
                <ul>
                  {['Panel en vivo, historial y métricas', 'Comisiones fijas o por tramos', 'Un acceso para cada barbero', 'Productos y gastos del día', 'Pagás mes a mes con Mercado Pago, sin débito automático'].map(t => <li key={t}><Icon name="check" />{t}</li>)}
                </ul>
                <Link className="lp-btn" to="/register">Probar {COMMERCIAL.trialDays} días gratis</Link>
              </div>
            </div>
          </section>
        )}

        <section className="lp-section" id="preguntas">
          <div className="lp-wrap lp-faq">
            <div>
              <h2>Lo que suelen preguntar.</h2>
              <p className="lp-lead">¿Te quedó otra duda? <a href={SUPPORT_WHATSAPP} target="_blank" rel="noopener noreferrer">Escribinos por WhatsApp</a>.</p>
            </div>
            <div>
              {FAQ.map(f => <details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>)}
            </div>
          </div>
        </section>

        <section className="lp-close">
          <Ribbon />
          <div className="lp-wrap">
            <h2>Que el próximo cierre se haga solo.</h2>
            <p>Creá tu barbería, cargá tus precios y registrá la primera atención.</p>
            <Link className="lp-btn lp-btn-light" to="/register">Probar gratis</Link>
            <small>{trial}</small>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-wrap">
          <div><Brand /><p>Gestión para barberías.</p></div>
          <nav aria-label="Pie de página">
            <Link to="/login">Ingresar</Link>
            <Link to="/register">Crear mi barbería</Link>
            <a href={SUPPORT_WHATSAPP} target="_blank" rel="noopener noreferrer">Soporte por WhatsApp</a>
            {/* P-7: los enlaces legales aparecen solo cuando los textos están completos y aprobados. */}
            {LEGAL_READY && <><Link to="/terminos">Términos</Link><Link to="/privacidad">Privacidad</Link></>}
          </nav>
          <small>© {new Date().getFullYear()} Barberos</small>
        </div>
      </footer>
    </div>
  )
}
