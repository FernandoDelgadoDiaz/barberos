// P-7: texto de Términos y condiciones y de la Política de privacidad.
// Describe el funcionamiento real de Barberos. Los datos del prestador y las
// condiciones comerciales vienen de src/legal/legal.ts: acá no se escribe ninguno.
// No es un texto revisado por un profesional del derecho hasta que Fernando lo
// confirme (LEGAL_APPROVED).
import { LEGAL_COMMERCIAL, LEGAL_ENTITY, type LegalEntity } from './legal.ts'

export type LegalSection = { title: string; body: string[] }
export type LegalKind = 'terminos' | 'privacidad'
type Commercial = typeof LEGAL_COMMERCIAL

export function termsSections(e: LegalEntity = LEGAL_ENTITY, c: Commercial = LEGAL_COMMERCIAL): LegalSection[] {
  return [
    { title: '1. Partes y objeto', body: [
      `Estos términos regulan el uso de Barberos, un sistema en línea de gestión para barberías que permite registrar atenciones, ventas de productos, propinas y turnos de trabajo, calcular comisiones y consultar la caja y los paneles del negocio. El servicio lo presta ${e.legalName}, CUIT ${e.taxId}, con domicilio en ${e.address} (en adelante, "el prestador"). Contacto: ${e.contactEmail}.`,
      'Quien registra una barbería (en adelante, "el cliente") acepta estos términos y la Política de privacidad al crear la cuenta.',
    ] },
    { title: '2. Cuenta y accesos', body: [
      'Quien registra la barbería declara tener facultades para hacerlo en nombre del negocio y que los datos que carga son verdaderos.',
      'El cliente es responsable de guardar sus credenciales, de los accesos que crea para su equipo y de lo que se registre con ellos. Si advierte un uso no autorizado, debe cambiar la contraseña y avisar al prestador.',
    ] },
    { title: '3. Prueba gratuita', body: [
      'Las barberías nuevas tienen una prueba gratuita, sin tarjeta, por la cantidad de días que se informa al registrarse.',
      'Al terminar la prueba, el acceso se suspende hasta que se pague el abono. La información cargada se conserva.',
    ] },
    { title: '4. Precio y pago', body: [
      'El abono es mensual, por barbería, al precio vigente que informa la aplicación al momento de pagar. Se paga por adelantado a través de Mercado Pago. No hay débito automático: cada período se paga por separado.',
      `Si el abono vence y no se paga, hay ${c.graceDays} días de gracia. Después, el acceso se suspende hasta regularizar el pago, sin borrar la información.`,
      `Un cambio de precio se informa con al menos ${c.priceChangeNoticeDays} días de anticipación y rige desde el primer período que se pague después de ese plazo.`,
      'El prestador emite el comprobante fiscal que corresponda por cada pago.',
    ] },
    { title: '5. Baja', body: [
      `El cliente puede dejar de usar el servicio cuando quiera: alcanza con no pagar el período siguiente o pedir la baja a ${e.contactEmail}. No se cobran períodos posteriores a la baja.`,
      'Los períodos ya pagados no se reintegran, salvo que la normativa aplicable disponga otra cosa.',
    ] },
    { title: '6. Información de la barbería', body: [
      'La información que carga el cliente (servicios, precios, atenciones, productos, comisiones y datos de su equipo) es del cliente. El cliente es responsable de su exactitud y de contar con lo necesario para cargarla, incluido informar a su equipo, según la Política de privacidad.',
      'El prestador usa esa información solo para prestar el servicio.',
    ] },
    { title: '7. Uso aceptable', body: [
      'No está permitido usar el sistema para fines ilícitos, intentar acceder a información de otras barberías, interferir con su funcionamiento ni registrar operaciones ficticias para engañar a terceros.',
      'El prestador puede suspender una cuenta que incumpla esta cláusula, avisando al cliente.',
    ] },
    { title: '8. Disponibilidad', body: [
      'El prestador hace esfuerzos razonables para que el servicio esté disponible y funcione correctamente, pero no garantiza un funcionamiento ininterrumpido ni libre de errores. Puede haber interrupciones por mantenimiento o por fallas de los proveedores de infraestructura.',
      'Los cálculos que muestra el sistema (comisiones, cajas y totales) se basan en lo que carga la barbería y en las reglas que configura. El cliente debe revisarlos antes de liquidar pagos a su equipo.',
    ] },
    { title: '9. Responsabilidad', body: [
      `En la medida que lo permita la ley, el prestador no responde por lucro cesante ni por daños indirectos, y su responsabilidad total por cualquier reclamo se limita al importe que el cliente pagó por el servicio en los ${c.liabilityCapMonths} meses anteriores al hecho.`,
    ] },
    { title: '10. Cambios en estos términos', body: [
      'Si estos términos cambian de forma sustancial, se publicará una nueva versión con su fecha y se pedirá aceptarla.',
    ] },
    { title: '11. Ley aplicable y jurisdicción', body: [
      `Estos términos se rigen por las leyes de la República Argentina. Ante cualquier controversia, las partes se someten a ${e.jurisdiction}.`,
    ] },
  ]
}

export function privacySections(e: LegalEntity = LEGAL_ENTITY, c: Commercial = LEGAL_COMMERCIAL): LegalSection[] {
  return [
    { title: '1. Responsable', body: [
      `Responsable de la base de datos del servicio: ${e.legalName}, CUIT ${e.taxId}, con domicilio en ${e.address}. Consultas sobre datos personales: ${e.contactEmail}.`,
    ] },
    { title: '2. Qué datos se tratan', body: [
      'Del dueño de la barbería: nombre, correo electrónico, teléfono de contacto y contraseña (guardada cifrada por el proveedor de autenticación; nadie puede leerla).',
      'Del equipo de la barbería: nombre, correo electrónico y los registros de trabajo que se cargan (turnos, atenciones, importes, medios de pago, propinas y comisiones).',
      'De la barbería: nombre, horarios, servicios, productos, precios y pagos del abono.',
      'Los datos de tarjetas y medios de pago los procesa Mercado Pago: Barberos no los recibe ni los guarda.',
    ] },
    { title: '3. Para qué se usan', body: [
      'Para prestar el servicio: registrar la actividad de la barbería, calcular comisiones y mostrar la caja y los paneles; para administrar la prueba gratuita, el abono y sus pagos; y para comunicaciones sobre la cuenta.',
      'No se usan para publicidad ni se venden a terceros.',
    ] },
    { title: '4. Datos que la barbería carga sobre su equipo', body: [
      'Respecto de los datos de su equipo y de su actividad, la barbería es la responsable y el prestador los trata por cuenta de ella, solo para prestar el servicio, sin aplicarlos a otro fin ni cederlos. La barbería debe informar a su equipo que usa Barberos.',
    ] },
    { title: '5. Proveedores y transferencia internacional', body: [
      'El servicio funciona con proveedores que alojan y procesan la información: Supabase (base de datos y autenticación), Netlify (alojamiento de la aplicación y funciones del servidor) y Mercado Pago (cobro del abono).',
      `La base de datos está alojada en ${c.dataLocation}. Al aceptar esta política, el titular presta su consentimiento para esa transferencia internacional de datos.`,
    ] },
    { title: '6. Conservación', body: [
      `Los datos se conservan mientras la cuenta esté activa. Después de la baja se conservan ${c.retentionDaysAfterCancel} días, por si el cliente decide volver o necesita una copia, y luego se eliminan, salvo los registros de pagos que deban conservarse por obligaciones legales.`,
    ] },
    { title: '7. Seguridad', body: [
      'El acceso a la información está separado por barbería y por rol (dueño o barbero), las conexiones viajan cifradas y las operaciones de caja se registran desde el servidor.',
      'En el navegador se guarda solo lo necesario para mantener la sesión iniciada y recordar un alta en curso. No se usan cookies de publicidad ni de seguimiento.',
    ] },
    { title: '8. Derechos del titular', body: [
      `Podés pedir acceso, rectificación, actualización o supresión de tus datos escribiendo a ${e.contactEmail}. Se responde dentro de los plazos de la Ley 25.326 de Protección de los Datos Personales.`,
      'El titular de los datos personales tiene la facultad de ejercer el derecho de acceso a los mismos en forma gratuita a intervalos no inferiores a seis meses, salvo que se acredite un interés legítimo al efecto conforme lo establecido en el artículo 14, inciso 3 de la Ley N° 25.326.',
      'La Agencia de Acceso a la Información Pública, en su carácter de Órgano de Control de la Ley N° 25.326, tiene la atribución de atender las denuncias y reclamos que interpongan quienes resulten afectados en sus derechos por incumplimiento de las normas vigentes en materia de protección de datos personales.',
    ] },
    { title: '9. Cambios en esta política', body: [
      'Si esta política cambia de forma sustancial, se publicará una nueva versión con su fecha y se pedirá aceptarla.',
    ] },
  ]
}

export function legalSections(kind: LegalKind, e: LegalEntity = LEGAL_ENTITY, c: Commercial = LEGAL_COMMERCIAL): LegalSection[] {
  return kind === 'terminos' ? termsSections(e, c) : privacySections(e, c)
}

/** Texto canónico de la versión (los dos documentos), base de LEGAL_CONTENT_SHA256. */
export function legalCanonicalText(e: LegalEntity = LEGAL_ENTITY, c: Commercial = LEGAL_COMMERCIAL): string {
  return JSON.stringify({ terminos: termsSections(e, c), privacidad: privacySections(e, c) })
}
