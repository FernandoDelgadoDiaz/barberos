-- Reversión de 20261223090000_signup_hourly_cap.sql. Quitar el trigger ANTES de
-- volver a una versión anterior del servidor: el create-tenant anterior no
-- entrega referencia de soporte si el trigger rechaza un alta y además falla el
-- borrado de la cuenta (ver scripts/release/README.md). No toca datos.
DROP TRIGGER IF EXISTS trg_signup_hourly_cap ON public.tenants;
DROP FUNCTION IF EXISTS public.enforce_signup_hourly_cap();
