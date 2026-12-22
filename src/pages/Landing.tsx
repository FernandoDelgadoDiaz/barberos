import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import LiveClose from '../components/landing/LiveClose'
import Screens from '../components/landing/Screens'
import { COMMERCIAL } from '../config/commercial'
import { LEGAL_READY } from '../legal/legal'
import './landing.css'

const SUPPORT_WHATSAPP = 'https://wa.me/542966785213'
const pesos = (n: number) => '$' + Math.round(n).toLocaleString('es-AR')

function Brand() {
  return (
    <span className="lp-brand">
      <img src="/landing/logo.webp" width="28" height="28" alt="" />
      Barberos
    </span>
  )
}

const CHORES = ['Sumar los cortes uno por uno', 'Separar efectivo de transferencia', 'Sacar la parte de cada barbero', 'Restar los insumos', 'Confiar en la memoria']

const INCLUDED = ['Todo tu equipo, cada uno con su acceso', 'Comisión fija o por tramos', 'Productos y gastos del día', 'Historial y métricas', 'Mes a mes, sin débito automático']

const FAQ: { q: string; a: ReactNode }[] = [
  { q: '¿Cuánto cuesta?', a: COMMERCIAL.confirmed
    ? `${pesos(COMMERCIAL.monthlyPriceArs)} por mes por barbería, después de ${COMMERCIAL.trialDays} días de prueba sin cargo. No te pedimos tarjeta para empezar.`
    : 'Crear tu barbería y probarla es gratis, y no te pedimos tarjeta. Cuando termina la prueba, la app te muestra el precio mensual antes de pagar y ahí decidís si seguís.' },
  { q: '¿Cómo empiezo?', a: 'Creás tu barbería con los servicios, los precios y las comisiones, sumás a tu equipo y registran la primera atención. Se hace desde el celular.' },
  { q: '¿Tengo que instalar algo?', a: 'No. Barberos se abre en el navegador del celular o de la computadora. Si querés, lo agregás a la pantalla de inicio y lo usás como una app más. Necesitás conexión a internet.' },
  { q: 'Yo también corto. ¿Me sirve?', a: 'Sí. Al registrarte elegís si solo administrás, si tus servicios usan las mismas reglas que el equipo o si te queda el 100 % de lo que hacés vos.' },
  { q: '¿Puedo cambiar las comisiones más adelante?', a: 'Sí, desde Configuración. Cambiar las reglas no modifica por sí solo lo que ya registraste. Si anulás una atención, las siguientes de ese barbero en ese turno se recalculan con las reglas vigentes.' },
  { q: '¿Qué pasa si un barbero carga algo mal?', a: 'Te avisa y vos anulás esa atención desde el Historial. Las comisiones siguientes de ese turno se recalculan y queda registrado quién la anuló y cuándo.' },
  { q: '¿Qué ve cada barbero?', a: 'Su pantalla muestra sus atenciones, su turno y su ganancia. El panel del negocio, con la facturación y tu parte, es para el dueño.' },
  { q: '¿Tiene turnos online o cobra con tarjeta?', a: 'No. Barberos se ocupa de lo que pasa cuando el cliente se sienta: registrar la atención, el medio de pago, la comisión y el cierre. Si hoy tomás turnos por WhatsApp o con otra agenda, podés seguir igual.' },
]

export default function Landing() {
  const { confirmed, trialDays, monthlyPriceArs } = COMMERCIAL
  const terms = confirmed ? `Sin tarjeta. Después, ${pesos(monthlyPriceArs)} por mes.` : 'Sin tarjeta para empezar.'
  const cta = confirmed ? `Probar ${trialDays} días gratis` : 'Probar gratis'
  return (
    <div className="lp">
      <a className="lp-skip" href="#contenido">Ir al contenido</a>

      <header className="lp-header">
        <div className="lp-wrap">
          <a href="/" aria-label="Barberos, inicio"><Brand /></a>
          <nav aria-label="Secciones">
            <a href="#producto">Cómo se ve</a>
            {confirmed && <a href="#precio">Precio</a>}
            <a href="#preguntas">Preguntas</a>
          </nav>
          <div className="lp-header-actions">
            <Link className="lp-login" to="/login">Ingresar</Link>
            <Link className="lp-btn lp-btn-small" to="/register">Probar gratis</Link>
          </div>
        </div>
      </header>

      <main id="contenido">
        <LiveClose terms={terms} cta={cta} />

        <section className="lp-night">
          <img src="/landing/foto-sillones-1600.webp" srcSet="/landing/foto-sillones-800.webp 800w, /landing/foto-sillones-1600.webp 1600w" sizes="100vw"
            width="1600" height="1067" loading="lazy" decoding="async" alt="Una barbería de noche, con sillones frente a los espejos" />
          <div className="lp-wrap">
            <h2>Se fue el último cliente.<br />Vos también te podés&nbsp;ir.</h2>
            <ul className="lp-chores" aria-label="Lo que dejás de hacer a mano">
              {CHORES.map(c => <li key={c}><del>{c}</del></li>)}
            </ul>
          </div>
        </section>

        <section className="lp-product" id="producto">
          <div className="lp-wrap">
            <h2>Vos ves todo. Cada barbero ve lo&nbsp;suyo.</h2>
            <Screens />
            <small>Pantallas reales, con una barbería de ejemplo.</small>
          </div>
        </section>

        {confirmed && (
          <section className="lp-price" id="precio" data-testid="landing-price">
            <div className="lp-wrap">
              <h2>Un precio. Todo el&nbsp;local.</h2>
              <p className="lp-price-value">{pesos(monthlyPriceArs)}<span>por mes</span></p>
              <p className="lp-price-trial">Los primeros {trialDays} días son gratis y sin tarjeta.</p>
              <ul>{INCLUDED.map(t => <li key={t}>{t}</li>)}</ul>
              <Link className="lp-btn" to="/register">{cta}</Link>
            </div>
          </section>
        )}

        <section className="lp-questions" id="preguntas">
          <div className="lp-wrap lp-faq">
            <div>
              <h2>Preguntas</h2>
              <p className="lp-lead">¿Otra duda? <a href={SUPPORT_WHATSAPP} target="_blank" rel="noopener noreferrer">Escribinos por WhatsApp</a>.</p>
            </div>
            <div>
              {FAQ.map(f => <details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>)}
            </div>
          </div>
        </section>

        <section className="lp-close">
          <div className="lp-wrap">
            <h2>Esta noche, cerrá sabiendo cuánto te&nbsp;quedó.</h2>
            <div>
              <Link className="lp-btn" to="/register">{cta}</Link>
              <small>{terms}</small>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-wrap">
          <Brand />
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
