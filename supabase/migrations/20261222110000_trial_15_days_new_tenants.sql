-- Prueba gratuita de 15 días sin tarjeta para barberías NUEVAS, en línea con la
-- oferta pública (landing: "15 días gratis · Sin tarjeta de crédito").
--
-- Solo cambia el valor por defecto de trial_days. El trigger set_trial_end lo usa
-- únicamente al crear una barbería (trial_ends_at = created_at + trial_days), así
-- que las barberías existentes conservan sus fechas y condiciones: no se actualiza
-- ninguna fila.
--
-- PENDIENTE DE APROBACIÓN COMERCIAL. No aplicar sin autorización.
-- Reversión: ALTER TABLE public.tenants ALTER COLUMN trial_days SET DEFAULT 14;

ALTER TABLE public.tenants ALTER COLUMN trial_days SET DEFAULT 15;
