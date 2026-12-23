import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { splitAttention } from '../../utils/commissionSplit'

// Un cierre de ejemplo que arma el visitante y se ve dentro del celular. No usa datos
// reales ni guarda nada. El reparto sale de la misma función que usa la app.
const SERVICES = [
  { name: 'Corte', price: 14000 },
  { name: 'Corte y barba', price: 19000 },
  { name: 'Barba', price: 9000 },
]
const TEAM = ['Bruno', 'Lautaro', 'Nico']
const BARBER_PCT = 50
const MAX = 40

interface Sale { barber: string; service: string; cash: boolean; total: number; barberPart: number; ownerPart: number }

const pesos = (n: number) => '$' + Math.round(n).toLocaleString('es-AR')

function sale(n: number, service: typeof SERVICES[number]): Sale {
  const split = splitAttention({ pricesCents: [service.price * 100], tipCents: 0, othersCents: 0, barberPct: BARBER_PCT, ownerPct: 100 - BARBER_PCT })
  return {
    barber: TEAM[n % TEAM.length], service: service.name, cash: n % 3 !== 1, total: service.price,
    barberPart: split.totalBarberCents / 100, ownerPart: split.totalOwnerCents / 100,
  }
}

// El día ya empezó: la pantalla se entiende sin tocar nada.
const START = [sale(0, SERVICES[0]), sale(1, SERVICES[1]), sale(2, SERVICES[2])]

/** El número sube hasta el valor nuevo; con movimiento reducido cambia de una. */
function useCountUp(value: number) {
  const [shown, setShown] = useState(value)
  const current = useRef(value)
  useEffect(() => {
    const from = current.current
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const start = performance.now()
    let raf = 0
    const step = (now: number) => {
      const t = reduced ? 1 : Math.min(1, Math.max(0, (now - start) / 420))
      current.current = from + (value - from) * (1 - (1 - t) ** 3)
      setShown(t === 1 ? value : current.current)
      if (t < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value])
  return shown
}

export default function LiveClose({ terms, cta }: { terms: string; cta: string }) {
  const [sales, setSales] = useState<Sale[]>(START)
  const sum = (pick: (s: Sale) => number) => sales.reduce((acc, s) => acc + pick(s), 0)
  const owner = sum(s => s.ownerPart)
  const total = sum(s => s.total)
  const cash = sum(s => (s.cash ? s.total : 0))
  const shown = useCountUp(owner)
  const added = sales.length - START.length
  const last = sales[sales.length - 1]
  // Arriba, quien atendió último: en el celular es la fila que se ve.
  const order = sales.map(s => s.barber)
  const team = [...TEAM].sort((a, b) => order.lastIndexOf(b) - order.lastIndexOf(a))

  return (
    <section className="lp-hero" data-testid="live-close">
      <div className="lp-wrap lp-hero-grid">
        <div className="lp-hero-title">
          <h1>¿Cuánto te quedó&nbsp;hoy?</h1>
          <p>{added < 3 ? 'Barberos hace la cuenta por vos. Probalo:' : 'Listo. Esto ya no lo hacés más a mano.'}</p>
        </div>

        <div className="lp-live">
          <div className="lp-live-phone">
            <img src="/landing/celular-vivo-675.webp" width="675" height="1414" alt="" fetchPriority="high" />
            <div className="lp-live-screen" role="group" aria-label="Cierre de ejemplo en el celular del dueño">
              <p className="lp-live-top"><b>Barbería Central</b><span>Ejemplo</span></p>
              <div className="lp-live-card">
                <p>Tu parte hoy</p>
                <strong data-testid="live-owner">{pesos(shown)}</strong>
                <p>de <span data-testid="live-total">{pesos(total)}</span> que entraron</p>
              </div>
              <p className="lp-live-label">Para cada barbero</p>
              <ul>
                {team.map(name => {
                  const own = sales.filter(s => s.barber === name)
                  return (
                    // La clave cambia con cada atención nueva: así la fila se vuelve a iluminar.
                    <li key={`${name}-${own.length}`} data-new={added > 0 && last.barber === name}>
                      <i aria-hidden="true">{name[0]}</i>
                      <span>{name}<small>{own.length === 1 ? '1 atención' : `${own.length} atenciones`}</small></span>
                      <b data-testid="live-barber">{pesos(own.reduce((acc, s) => acc + s.barberPart, 0))}</b>
                    </li>
                  )
                })}
              </ul>
              <p className="lp-live-label">Cómo pagaron</p>
              <dl>
                <div><dt>Efectivo</dt><dd data-testid="live-cash">{pesos(cash)}</dd></div>
                <div><dt>Transferencia</dt><dd data-testid="live-transfer">{pesos(total - cash)}</dd></div>
              </dl>
            </div>
          </div>
        </div>

        <div className="lp-hero-actions">
          <div className="lp-keys" role="group" aria-label="Cargar una atención de ejemplo">
            {SERVICES.map(s => (
              <button key={s.name} type="button" onClick={() => setSales([...sales, sale(sales.length, s)])} disabled={added >= MAX}>
                <span>{s.name}</span><b>{pesos(s.price)}</b>
              </button>
            ))}
          </div>
          <Link className="lp-btn" to="/register">{cta}</Link>
          <small>{terms}</small>
        </div>
        <p className="lp-sr" aria-live="polite">{added > 0 ? `${last.service} de ${last.barber}. Tu parte: ${pesos(owner)}.` : ''}</p>
      </div>
    </section>
  )
}
