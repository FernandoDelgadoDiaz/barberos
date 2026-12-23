-- Reversión de 20261224100000_auto_close_shifts.sql.
-- Antes: apagar el programador (auto-close-scheduler-off.sql) y volver al servidor
-- y al panel anteriores. Los turnos ya cerrados conservan sus importes; se pierde
-- el registro de cierres automáticos (exportarlo antes si hace falta).
DROP FUNCTION IF EXISTS public.auto_close_run(timestamptz);
DROP FUNCTION IF EXISTS public.auto_close_preview(uuid, timestamptz, boolean, time, integer);
DROP FUNCTION IF EXISTS public.auto_close_evaluate(uuid, timestamptz, boolean, time, integer);
DROP TABLE IF EXISTS public.shift_close_events;
ALTER TABLE public.tenants
  DROP COLUMN IF EXISTS timezone,
  DROP COLUMN IF EXISTS auto_close_idle_minutes,
  DROP COLUMN IF EXISTS auto_close_time,
  DROP COLUMN IF EXISTS auto_close_enabled;
