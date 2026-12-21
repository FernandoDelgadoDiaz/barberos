-- R-4: tope estricto de altas nuevas por hora, aplicado de forma atómica.
--
-- create-tenant ya consulta cuántas barberías se crearon en la última hora, pero
-- contar e insertar son pasos separados: dos altas simultáneas pueden pasar las
-- dos el control. Este trigger hace el control dentro de la misma transacción
-- del INSERT y lo serializa con un lock de transacción: la segunda alta espera a
-- que la primera termine y cuenta la fila ya confirmada.
--
-- Solo afecta INSERT en tenants (únicamente lo hace create-tenant). No modifica
-- ninguna fila existente ni a las barberías en operación. El error que levanta
-- ('signup_rate_limited') lo traduce create-tenant a HTTP 429 y deshace la
-- cuenta creada para ese intento.
--
-- Mismo valor que MAX_SIGNUPS_PER_HOUR en netlify/functions/create-tenant.ts.
--
-- NO APLICADA. Aplicar solo con autorización.
-- Reversión:
--   DROP TRIGGER IF EXISTS trg_signup_hourly_cap ON public.tenants;
--   DROP FUNCTION IF EXISTS public.enforce_signup_hourly_cap();

CREATE OR REPLACE FUNCTION public.enforce_signup_hourly_cap()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_recent integer;
BEGIN
  -- Lock de transacción con una clave fija: serializa las altas concurrentes.
  PERFORM pg_advisory_xact_lock(hashtext('barberos:signup_hourly_cap'));
  -- En READ COMMITTED cada consulta de la función toma una foto nueva, así que
  -- después de esperar el lock ve las altas ya confirmadas.
  SELECT count(*) INTO v_recent
  FROM public.tenants
  WHERE created_at >= now() - interval '1 hour';
  IF v_recent >= 10 THEN
    RAISE EXCEPTION 'signup_rate_limited' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_signup_hourly_cap ON public.tenants;
CREATE TRIGGER trg_signup_hourly_cap
  BEFORE INSERT ON public.tenants
  FOR EACH ROW EXECUTE FUNCTION public.enforce_signup_hourly_cap();

-- Igual que las demás funciones de trigger: no se expone como RPC.
REVOKE EXECUTE ON FUNCTION public.enforce_signup_hourly_cap() FROM PUBLIC, anon, authenticated;
