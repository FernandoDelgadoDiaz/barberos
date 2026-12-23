-- SOLO LECTURA. Qué haría el cierre automático ahora con cada turno abierto.
-- Reemplazar REEMPLAZAR-ID-BARBERIA. Los tres últimos valores permiten probar una
-- configuración antes de guardarla (activado, hora, minutos de inactividad).
-- El segundo valor es el instante a simular: puede ser uno futuro.
SELECT barber_name, started_at, decision, reason, due_at, last_activity_at, earliest_close_at,
       total_services, total_revenue, barber_earnings, owner_earnings, issues
FROM public.auto_close_preview('REEMPLAZAR-ID-BARBERIA'::uuid, now(), true, '02:00', 90);
