import { useRef, useState } from 'react'

const SCREENS = [
  { shot: 'celular-dueno', tab: 'Vos', text: 'Cada atención aparece apenas la cargan.', alt: 'Panel del dueño con la facturación de hoy, los servicios, su parte y la actividad de cada barbero' },
  { shot: 'celular-barbero', tab: 'Tu barbero', text: 'Registra lo que hizo y ve su ganancia.', alt: 'Pantalla del barbero con su turno activo, servicios, clientes y ganancia del turno' },
  { shot: 'celular-historial', tab: 'La semana', text: 'Cuánto entró cada día y por qué medio.', alt: 'Historial semanal con ingresos, ganancia neta y un gráfico de ingresos por día' },
]

/** En el celular se ve una pantalla por vez, deslizando o con los botones; en la computadora, las tres. */
export default function Screens() {
  const list = useRef<HTMLUListElement>(null)
  const [active, setActive] = useState(0)
  const go = (i: number) => list.current?.scrollTo({ left: i * list.current.clientWidth })
  return (
    <>
      <div className="lp-tabs" role="group" aria-label="Elegir pantalla">
        {SCREENS.map((s, i) => <button key={s.shot} type="button" aria-pressed={i === active} onClick={() => go(i)}>{s.tab}</button>)}
      </div>
      <ul className="lp-screens" ref={list} tabIndex={0} aria-label="Pantallas de Barberos"
        onScroll={e => setActive(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
        {SCREENS.map(s => (
          <li key={s.shot}>
            <img src={`/landing/${s.shot}-720.webp`} srcSet={`/landing/${s.shot}-440.webp 440w, /landing/${s.shot}-720.webp 720w`} sizes="(min-width:900px) 240px, 176px"
              width="720" height="1465" alt={s.alt} loading="lazy" decoding="async" />
            <h3>{s.tab}</h3>
            <p>{s.text}</p>
          </li>
        ))}
      </ul>
    </>
  )
}
