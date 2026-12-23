-- Reversión de 20261224090000_shift_close_core.sql.
-- Antes: volver al servidor anterior (el nuevo llama a close_shift y close_day) y
-- revertir el cierre automático (revert-auto-close.sql).
-- Los importes de los turnos cerrados se conservan; se pierde solo la marca de
-- cómo se cerró cada uno.
DROP TRIGGER IF EXISTS trg_service_logs_shift_open ON public.service_logs;
DROP TRIGGER IF EXISTS trg_appointments_shift_open ON public.appointments;
DROP FUNCTION IF EXISTS public.guard_shift_open();
DROP FUNCTION IF EXISTS public.close_day(uuid, uuid, date);
DROP FUNCTION IF EXISTS public.close_shift(uuid, uuid, uuid, text, timestamptz);
DROP FUNCTION IF EXISTS public.shift_settlement(uuid, timestamptz);
DROP INDEX IF EXISTS public.idx_product_sales_appointment;
DROP INDEX IF EXISTS public.idx_appointments_shift;
DROP INDEX IF EXISTS public.idx_service_logs_shift;
ALTER TABLE public.shifts DROP COLUMN IF EXISTS last_activity_at, DROP COLUMN IF EXISTS close_source;
