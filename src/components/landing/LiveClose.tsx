import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { splitAttention } from '../../utils/commissionSplit'

// Un cierre de ejemplo que arma el visitante. No usa datos reales ni guarda nada.
// El reparto sale de la misma función que usa la app.
const SERVICES = [
  { name: 'Corte', price: 14000 },
  { name: 'Corte y barba', price: 19000 },
  { name: 'Barba', price: 9000 },
]
const TEAM = ['Bruno', 'Lautaro', 'Nico']
const BARBER_PCT = 50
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
  const [sales, setSales] = useState<Sale[]>([])
  const next = useRef(0)

  const add = (service: typeof SERVICES[number]) => {
    if (sales.length >= MAX) return
    const n = next.current++
    const split = splitAttention({ pricesCents: [service.price * 100], tipCents: 0, othersCents: 0, barberPct: BARBER_PCT, ownerPct: 100 - BARBER_PCT })
    setSales([...sales, {
      id: n, barber: TEAM[n % TEAM.length], service: service.name, cash: n % 3 !== 1, total: service.price,
      barberPart: split.totalBarberCents / 100, ownerPart: split.totalOwnerCents / 100,
    }])
  }

  const sum = (pick: (s: Sale) => number) => sales.reduce((acc, s) => acc + pick(s), 0)
  const owner = sum(s => s.ownerPart)
  const total = sum(s => s.total)
  const cash = sum(s => (s.cash ? s.total : 0))
  const shown = useCountUp(owner)
  const last = sales[sales.length - 1]

  return (
    <section className="lp-hero" data-testid="live-close">
      <div className="lp-wrap lp-hero-grid">
        <div className="lp-hero-main">
          <h1>¿Cuánto te quedó&nbsp;hoy?</h1>
          <p className="lp-answer" data-testid="live-owner" data-empty={sales.length === 0}>{pesos(shown)}</p>
          <p className="lp-hint">{sales.length < 3 ? 'Tocá lo que se hizo hoy en tu local.' : 'Listo. Esto ya no lo hacés más a mano.'}</p>
          <div className="lp-keys" role="group" aria-label="Cargar una atención de ejemplo">
            {SERVICES.map(s => (
              <button key={s.name} type="button" onClick={() => add(s)} disabled={sales.length >= MAX}>
                <span>{s.name}</span><b>{pesos(s.price)}</b>
              </button>
            ))}
          </div>
        </div>

        <div className="lp-sheet" aria-label="Cierre de ejemplo" role="group">
          <dl>
            <div className="is-total"><dt>Entró</dt><dd data-testid="live-total">{pesos(total)}</dd></div>
            <div><dt>Efectivo</dt><dd data-testid="live-cash">{pesos(cash)}</dd></div>
            <div><dt>Transferencia</dt><dd data-testid="live-transfer">{pesos(total - cash)}</dd></div>
          </dl>
          <dl>
            <div className="is-total"><dt>Para tu equipo</dt><dd data-testid="live-team">{pesos(total - owner)}</dd></div>
            {TEAM.map(name => (
              <div key={name}><dt>{name}</dt><dd data-testid="live-barber">{pesos(sum(s => (s.barber === name ? s.barberPart : 0)))}</dd></div>
            ))}
          </dl>
          <p>Ejemplo al {BARBER_PCT} %
            <button type="button" onClick={() => setSales(sales.slice(0, -1))} disabled={!last}>Anular la última</button>
          </p>
        </div>

        <div className="lp-hero-cta">
          <Link className="lp-btn" to="/register">{cta}</Link>
          <small>{terms}</small>
        </div>
        <p className="lp-sr" aria-live="polite">{last ? `${last.service} de ${last.barber}. Te quedan ${pesos(owner)}.` : ''}</p>
      </div>
    </section>
  )
}
