-- SOLO LECTURA. Lo registrado desde T0 (inicio de la intervención), para
-- revisar después de una reversión. Reemplazar el valor de t0.
-- Columnas verificadas en producción: voided_attentions usa voided_at; las otras
-- tres tablas usan created_at.
WITH t0 AS (SELECT timestamptz '2026-12-22T13:00:00Z' AS at)
SELECT 'appointments' AS tabla, count(*) AS filas FROM public.appointments, t0 WHERE created_at >= t0.at
UNION ALL SELECT 'shifts', count(*) FROM public.shifts, t0 WHERE created_at >= t0.at
UNION ALL SELECT 'voided_attentions', count(*) FROM public.voided_attentions, t0 WHERE voided_at >= t0.at
UNION ALL SELECT 'tenants', count(*) FROM public.tenants, t0 WHERE created_at >= t0.at;
