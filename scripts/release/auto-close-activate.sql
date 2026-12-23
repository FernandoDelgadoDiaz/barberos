-- Activa el cierre automático para UNA barbería. Requiere autorización.
-- Reemplazar REEMPLAZAR-ID-BARBERIA. Tiene que devolver exactamente una fila.
-- Para apagarlo: el dueño desde Configuración, o el mismo UPDATE con false.
UPDATE public.tenants
SET auto_close_enabled = true, auto_close_time = '02:00', auto_close_idle_minutes = 90,
    timezone = 'America/Argentina/Rio_Gallegos'
WHERE id = 'REEMPLAZAR-ID-BARBERIA'::uuid
RETURNING name, auto_close_enabled, auto_close_time, auto_close_idle_minutes, timezone;
