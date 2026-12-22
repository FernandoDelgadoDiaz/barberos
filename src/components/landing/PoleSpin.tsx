import { useEffect, useRef } from 'react'

// Poste 3D propio (hecho en Blender). En reposo se ve la foto grande; en cada `turn`
// gira una vuelta con una tira de cuadros que se baja después de cargar la página.
const FRAMES = 30
const COLS = 6
const W = 448
const H = 720
const DURATION = 900

export default function PoleSpin({ turn }: { turn: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const sheet = useRef<HTMLImageElement | null>(null)

  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const load = () => {
      const img = new Image()
      img.src = '/landing/poste-giro.webp'
      img.decode().then(() => { sheet.current = img }, () => undefined)
    }
    if (document.readyState === 'complete') { load(); return }
    window.addEventListener('load', load, { once: true })
    return () => window.removeEventListener('load', load)
  }, [])

  useEffect(() => {
    const el = canvas.current
    const ctx = el?.getContext('2d')
    const img = sheet.current
    if (!turn || !el || !ctx || !img) return
    let raf = 0
    let last = -1
    const start = performance.now()
    const draw = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / DURATION))
      if (t === 1) { el.style.opacity = '0'; return }
      // Arranca rápido y frena, como si lo empujaran.
      const frame = Math.floor((1 - (1 - t) ** 2.2) * FRAMES) % FRAMES
      if (frame !== last) {
        last = frame
        ctx.clearRect(0, 0, W, H)
        ctx.drawImage(img, (frame % COLS) * W, Math.floor(frame / COLS) * H, W, H, 0, 0, W, H)
        el.style.opacity = '1'
      }
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(raf); el.style.opacity = '0' }
  }, [turn])

  return (
    <div className="lp-pole" aria-hidden="true">
      <img src="/landing/poste-1120.webp" srcSet="/landing/poste-640.webp 640w, /landing/poste-1120.webp 1120w" sizes="(min-width:900px) 520px, 92vw"
        width="1120" height="1800" alt="" fetchPriority="high" decoding="async" />
      <canvas ref={canvas} width={W} height={H} />
    </div>
  )
}
