// P-7: Términos y Privacidad.
//
// Los textos (src/legal/texts.ts) no llevan datos inventados: los datos del
// prestador y las condiciones comerciales se completan acá. Mientras falte
// alguno, o mientras Fernando no apruebe la versión, LEGAL_READY es false y:
//   - el alta NO pide aceptar nada (no se acepta un texto incompleto),
//   - /terminos y /privacidad no se publican (redirigen al inicio),
//   - el servidor no registra ninguna aceptación.
// Con LEGAL_READY en true, aceptar es obligatorio y create-tenant guarda en la
// cuenta la versión y la fecha de aceptación (app_metadata, fijado por el servidor).
//
// Para publicar: completar LEGAL_ENTITY, confirmar LEGAL_COMMERCIAL, pasar
// LEGAL_APPROVED a true y actualizar LEGAL_VERSION y LEGAL_CONTENT_SHA256 con lo
// que indique `node scripts/test-legal.mjs`. Cualquier cambio de texto sin
// cambiar la versión hace fallar el CI.

export interface LegalEntity {
  /** Razón social o nombre y apellido del responsable del servicio. */
  legalName: string
  /** CUIT o CUIL, con guiones (por ejemplo 20-12345678-9). */
  taxId: string
  /** Domicilio legal completo, con localidad y provincia. */
  address: string
  /** Correo para consultas, bajas y ejercicio de derechos sobre los datos. */
  contactEmail: string
  /** Tribunales competentes, por ejemplo: "los tribunales ordinarios de la ciudad de …, provincia de …". */
  jurisdiction: string
}

export const LEGAL_ENTITY: LegalEntity = {
  legalName: '',
  taxId: '',
  address: '',
  contactEmail: '',
  jurisdiction: '',
}

/**
 * Condiciones comerciales que el texto cita. graceDays y dataLocation salen del
 * funcionamiento real (tenants.grace_days por defecto 5; Supabase en us-east-1).
 * priceChangeNoticeDays, retentionDaysAfterCancel y liabilityCapMonths son
 * PROPUESTAS a confirmar por Fernando y a revisar por un profesional.
 */
export const LEGAL_COMMERCIAL = {
  graceDays: 5,
  priceChangeNoticeDays: 30,
  retentionDaysAfterCancel: 90,
  liabilityCapMonths: 3,
  dataLocation: 'Estados Unidos',
}

/** Fernando confirma que revisó el texto completo (y, si corresponde, su abogado). */
export const LEGAL_APPROVED = false

/** Fecha de la versión del texto. Cambia con cada cambio de contenido. */
export const LEGAL_VERSION = '2026-12-22'
/** Huella del texto completo de esta versión (la calcula scripts/test-legal.mjs). */
export const LEGAL_CONTENT_SHA256 = 'abfd6bde5eba12dcf26b098617cee8d353848c760e5566458048e1b5c573a1e6'

const FIELD_LABELS: Record<keyof LegalEntity, string> = {
  legalName: 'razón social o nombre del responsable',
  taxId: 'CUIT',
  address: 'domicilio legal',
  contactEmail: 'correo de contacto',
  jurisdiction: 'jurisdicción',
}

/** Datos del prestador que faltan, en palabras. */
export function legalMissingFields(entity: LegalEntity = LEGAL_ENTITY): string[] {
  return (Object.keys(FIELD_LABELS) as (keyof LegalEntity)[])
    .filter(k => entity[k].trim() === '')
    .map(k => FIELD_LABELS[k])
}

export function isLegalReady(entity: LegalEntity = LEGAL_ENTITY, approved: boolean = LEGAL_APPROVED): boolean {
  return approved && legalMissingFields(entity).length === 0
}

export const LEGAL_READY = isLegalReady()
