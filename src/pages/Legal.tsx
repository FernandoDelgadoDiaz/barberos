import { Link } from 'react-router-dom'
import { LEGAL_IS_DRAFT, LEGAL_VERSION } from '../legal/legal'

// P-7: Términos y Privacidad. BORRADOR sin revisión jurídica. Los datos entre
// corchetes los completa el responsable del servicio; no se inventan.

type Section = { title: string; body: string[] }

const TERMS: Section[] = [
  { title: '1. Quién presta el servicio', body: [
    'Aliada Barberías es un sistema en línea de gestión para barberías, prestado por [RAZÓN SOCIAL O NOMBRE DEL RESPONSABLE], CUIT [CUIT], con domicilio en [DOMICILIO] (en adelante, "el prestador"). Contacto: [CORREO DE CONTACTO].',
  ] },
  { title: '2. Alta y cuenta', body: [
    'Quien registra la barbería declara tener facultades para hacerlo y que los datos que carga son verdaderos.',
    'El dueño es responsable de sus credenciales y de los accesos que crea para su equipo, y de lo que se registre con ellos.',
  ] },
  { title: '3. Prueba gratuita y suscripción', body: [
    'Las barberías nuevas tienen un período de prueba gratuito, sin tarjeta, por la cantidad de días informada al registrarse.',
    'Terminada la prueba, el uso continúa con un abono mensual al precio vigente informado en la aplicación, que se paga a través de Mercado Pago. Si el abono no se paga, la cuenta puede suspenderse hasta regularizarlo.',
    '[A COMPLETAR: condiciones de cambio de precio, facturación, reintegros y baja.]',
  ] },
  { title: '4. Información que carga la barbería', body: [
    'La barbería es responsable de la información que registra (servicios, precios, atenciones, productos, comisiones y datos de su equipo) y de contar con lo necesario para cargarla.',
    'El prestador usa esa información solo para prestar el servicio, según la Política de privacidad.',
  ] },
  { title: '5. Uso aceptable', body: [
    'No está permitido usar el sistema para fines ilícitos, intentar acceder a información de otras barberías, interferir con su funcionamiento ni registrar operaciones ficticias con el fin de engañar a terceros.',
  ] },
  { title: '6. Disponibilidad y responsabilidad', body: [
    '[A COMPLETAR CON ASESORAMIENTO JURÍDICO: alcance del servicio, disponibilidad, copias de seguridad y límites de responsabilidad.]',
  ] },
  { title: '7. Cambios en estos términos', body: [
    'Si estos términos cambian de forma sustancial, se publicará una nueva versión y se pedirá aceptarla.',
  ] },
  { title: '8. Ley aplicable', body: [
    '[A COMPLETAR: ley aplicable y jurisdicción.]',
  ] },
]

const PRIVACY: Section[] = [
  { title: '1. Responsable', body: [
    'Responsable del tratamiento: [RAZÓN SOCIAL O NOMBRE DEL RESPONSABLE], CUIT [CUIT], [DOMICILIO]. Contacto para consultas sobre datos personales: [CORREO DE CONTACTO].',
  ] },
  { title: '2. Qué datos se tratan', body: [
    'Del dueño: nombre, correo electrónico, teléfono de contacto y contraseña (guardada de forma cifrada por el proveedor de autenticación).',
    'Del equipo: nombre, correo electrónico y los registros de trabajo que se cargan (turnos, atenciones, importes, medios de pago, propinas y comisiones).',
    'De la barbería: nombre, horarios, servicios, productos y precios.',
    'Datos técnicos necesarios para mantener la sesión iniciada.',
  ] },
  { title: '3. Para qué se usan', body: [
    'Para prestar el servicio: registrar la actividad de la barbería, calcular comisiones y mostrar los paneles; para administrar la suscripción y los pagos; y para comunicaciones sobre la cuenta.',
  ] },
  { title: '4. Con quién se comparten', body: [
    'Con proveedores que alojan y operan el servicio: Supabase (base de datos y autenticación), Netlify (alojamiento de la aplicación) y Mercado Pago (cobro de la suscripción). No se venden datos a terceros.',
    '[A COMPLETAR: ubicación de los servidores y transferencias internacionales.]',
  ] },
  { title: '5. Conservación', body: [
    '[A COMPLETAR: plazo de conservación de los datos y qué ocurre al dar de baja la cuenta.]',
  ] },
  { title: '6. Derechos', body: [
    'Podés pedir acceso, rectificación o supresión de tus datos escribiendo a [CORREO DE CONTACTO].',
    '[A REVISAR CON ASESORAMIENTO JURÍDICO: texto exigido por la Ley 25.326 de Protección de Datos Personales y autoridad de control.]',
  ] },
]

export function LegalPage({ kind }: { kind: 'terminos' | 'privacidad' }) {
  const isTerms = kind === 'terminos'
  const sections = isTerms ? TERMS : PRIVACY
  return (
    <main style={{ minHeight: '100vh', background: '#F4F5F7', padding: '24px 16px' }}>
      <article style={{ maxWidth: '720px', margin: '0 auto', background: '#fff', borderRadius: '12px', padding: '28px 20px', color: '#1E2A3A', lineHeight: 1.6, fontSize: '15px' }}>
        <h1 style={{ fontFamily: 'Syne, sans-serif', fontSize: '24px', marginBottom: '4px' }}>
          {isTerms ? 'Términos y condiciones' : 'Política de privacidad'}
        </h1>
        <p style={{ color: '#666', fontSize: '13px', marginBottom: '16px' }}>Versión {LEGAL_VERSION}</p>
        {LEGAL_IS_DRAFT && (
          <p data-testid="legal-draft-notice" role="note" style={{ background: '#fff8e1', border: '1px solid #f0c36d', borderRadius: '8px', padding: '10px 12px', fontSize: '13px', marginBottom: '20px' }}>
            Borrador pendiente de revisión jurídica. Los datos entre corchetes todavía no están completos.
          </p>
        )}
        {sections.map(s => (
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
