import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { splitAttention } from '../../utils/commissionSplit'
import PoleSpin from './PoleSpin'

// Un cierre de ejemplo que arma el visitante. No usa datos reales ni guarda nada.
// El reparto sale de la misma función que usa la app.
const SERVICES = [
  { name: 'Corte', price: 14000 },
  { name: 'Corte y barba', price: 19000 },
  { name: 'Barba', price: 9000 },
]
const TEAM = ['Bruno', 'Lautaro', 'Nico']
const MAX = 40

interface Sale { id: number; barber: string; service: string; cash: boolean; total: number; barberPart: number; ownerPart: number }

const pesos = (n: number) => '$' + Math.round(n).toLocaleString('es-AR')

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
      const t = reduced ? 1 : Math.min(1, Math.max(0, (now - start) / 520))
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
  const [sales, setSales] = useState<Sale[]>([])
  const [pct, setPct] = useState(50)
  const [turn, setTurn] = useState(0)
  const next = useRef(0)

  const add = (service: typeof SERVICES[number]) => {
    if (sales.length >= MAX) return
    const n = next.current++
    const split = splitAttention({ pricesCents: [service.price * 100], tipCents: 0, othersCents: 0, barberPct: pct, ownerPct: 100 - pct })
    setSales([...sales, {
      id: n, barber: TEAM[n % TEAM.length], service: service.name, cash: n % 3 !== 1, total: service.price,
      barberPart: split.totalBarberCents / 100, ownerPart: split.totalOwnerCents / 100,
    }])
    setTurn(turn + 1)
  }

  const sum = (pick: (s: Sale) => number) => sales.reduce((acc, s) => acc + pick(s), 0)
  const owner = sum(s => s.ownerPart)
  const total = sum(s => s.total)
  const cash = sum(s => (s.cash ? s.total : 0))
  const shown = useCountUp(owner)
  const last = sales[sales.length - 1]

  return (
    <section className="lp-hero" data-testid="live-close">
      <PoleSpin turn={turn} />
      <div className="lp-wrap lp-hero-grid">
        <div className="lp-hero-main">
          <h1>¿Cuánto te quedó&nbsp;hoy?</h1>
          <p className="lp-answer" data-testid="live-owner" data-empty={sales.length === 0}>{pesos(shown)}</p>
          <p className="lp-hint">{sales.length < 3 ? 'Tocá lo que se hizo hoy en el local. La cuenta se hace sola.' : 'Listo. Esto ya no lo hacés más a mano.'}</p>
          <div className="lp-keys" role="group" aria-label="Cargar una atención de ejemplo">
            {SERVICES.map(s => (
              <button key={s.name} type="button" onClick={() => add(s)} disabled={sales.length >= MAX}>
                <span>{s.name}</span><b>{pesos(s.price)}</b>
              </button>
            ))}
          </div>
          <Link className="lp-btn" to="/register">{cta}</Link>
          <small>{terms}</small>
        </div>

        <div className="lp-ticket" aria-label="Cierre de ejemplo" role="group">
          <p className="lp-ticket-title">Cierre de hoy <span>Ejemplo</span></p>
          <ol className="lp-ticket-lines">
            {sales.length === 0 && <li className="is-empty">Todavía no entró nadie.</li>}
            {sales.slice(-3).map(s => (
              <li key={s.id}><span>{s.barber}<em>{s.service}, {s.cash ? 'efectivo' : 'transferencia'}</em></span><b>{pesos(s.total)}</b></li>
            ))}
          </ol>
          <dl>
            <div className="is-total"><dt>Entró</dt><dd data-testid="live-total">{pesos(total)}</dd></div>
            <div className="is-sub"><dt>Efectivo</dt><dd data-testid="live-cash">{pesos(cash)}</dd></div>
            <div className="is-sub"><dt>Transferencia</dt><dd data-testid="live-transfer">{pesos(total - cash)}</dd></div>
            {TEAM.map(name => (
              <div key={name}><dt>Para {name}</dt><dd data-testid="live-barber">{pesos(sum(s => (s.barber === name ? s.barberPart : 0)))}</dd></div>
            ))}
            <div className="is-owner"><dt>Te queda a vos</dt><dd>{pesos(owner)}</dd></div>
          </dl>
          <div className="lp-rule">
            <span id="lp-rule-label">El barbero se lleva</span>
            <div role="group" aria-labelledby="lp-rule-label">
              <button type="button" aria-label="Bajar 5 puntos" onClick={() => setPct(pct - 5)} disabled={pct <= 0}>−</button>
              <output data-testid="live-pct">{pct} %</output>
              <button type="button" aria-label="Subir 5 puntos" onClick={() => setPct(pct + 5)} disabled={pct >= 100}>+</button>
            </div>
            <small>Vale para las próximas atenciones, igual que en la app.</small>
          </div>
          <button type="button" className="lp-undo" onClick={() => setSales(sales.slice(0, -1))} disabled={!last}>Anular la última</button>
        </div>
        <p className="lp-sr" aria-live="polite">{last ? `${last.service} de ${last.barber}. Te quedan ${pesos(owner)}.` : ''}</p>
      </div>
    </section>
  )
}
