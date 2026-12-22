import { Link, Navigate } from 'react-router-dom'
import { LEGAL_READY, LEGAL_VERSION } from '../legal/legal'
import { legalSections, type LegalKind } from '../legal/texts'

// P-7: Términos y Privacidad. Mientras falten datos del prestador o la
// aprobación de Fernando (LEGAL_READY false), las páginas no se publican.
export function LegalPage({ kind }: { kind: LegalKind }) {
  if (!LEGAL_READY) return <Navigate to="/" replace />
  const isTerms = kind === 'terminos'
  return (
    <main style={{ minHeight: '100vh', background: '#F4F5F7', padding: '24px 16px' }}>
      <article style={{ maxWidth: '720px', margin: '0 auto', background: '#fff', borderRadius: '12px', padding: '28px 20px', color: '#1E2A3A', lineHeight: 1.6, fontSize: '15px' }}>
        <h1 style={{ fontFamily: 'Syne, sans-serif', fontSize: '24px', marginBottom: '4px' }}>
          {isTerms ? 'Términos y condiciones' : 'Política de privacidad'}
        </h1>
        <p style={{ color: '#666', fontSize: '13px', marginBottom: '16px' }}>Versión {LEGAL_VERSION}</p>
        {legalSections(kind).map(s => (
          <section key={s.title} style={{ marginBottom: '18px' }}>
            <h2 style={{ fontSize: '16px', fontWeight: 700, marginBottom: '6px' }}>{s.title}</h2>
            {s.body.map((p, i) => <p key={i} style={{ marginBottom: '6px' }}>{p}</p>)}
          </section>
        ))}
        <p style={{ fontSize: '14px', marginTop: '24px' }}>
          {isTerms ? <Link to="/privacidad">Ver la Política de privacidad</Link> : <Link to="/terminos">Ver los Términos y condiciones</Link>}
          {' · '}<Link to="/register">Volver al registro</Link>
        </p>
      </article>
    </main>
  )
}
