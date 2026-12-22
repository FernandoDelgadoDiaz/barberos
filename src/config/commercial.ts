// Condiciones comerciales que muestra la landing.
//
// Mientras CONFIRMED sea false, la landing no menciona precio ni cantidad de días
// de prueba: solo dice lo que es cierto hoy (probar es gratis y sin tarjeta).
// Para publicarlas, confirmar antes que coincidan con lo que cobra y otorga el
// sistema:
//   - monthlyPriceArs = MP_PRICE_ARS en Netlify (lo que cobra create-payment);
//   - trialDays = valor por defecto de tenants.trial_days en la base.
// y recién entonces pasar CONFIRMED a true. No cambia ningún cobro ni ninguna
// prueba: es solo el texto de la página.
const CONFIRMED = false

/** Permite revisar la sección en una compilación local, sin publicarla. */
const PREVIEW = import.meta.env.VITE_PREVIEW_COMMERCIAL === '1'

export const COMMERCIAL = {
  confirmed: CONFIRMED || PREVIEW,
  monthlyPriceArs: 30000,
  trialDays: 15,
} as const
