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
//
// Es la única llave, a propósito: ninguna variable de entorno puede mostrar las
// condiciones sin confirmar (scripts/test-commercial-hidden.mjs lo comprueba).
const CONFIRMED = false

export const COMMERCIAL = {
  confirmed: CONFIRMED,
  monthlyPriceArs: 30000,
  trialDays: 15,
} as const
