-- Programa el cierre automático con Supabase Cron (pg_cron). Requiere autorización.
-- Corre SQL dentro de la base: sin direcciones públicas ni claves.
-- Cada 15 minutos; mientras ninguna barbería lo active, no hace nada. Si una
-- ejecución se pierde, la siguiente cierra lo pendiente.
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
-- Como indica la documentación de Supabase: ahí postgres no es superusuario.
GRANT USAGE ON SCHEMA cron TO postgres;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA cron TO postgres;
SELECT cron.schedule('barberos-auto-close', '*/15 * * * *', 'SELECT public.auto_close_run()');
-- Historial de ejecuciones de esta tarea: 30 días.
SELECT cron.schedule('barberos-auto-close-history', '20 9 * * *', $$
  DELETE FROM cron.job_run_details d USING cron.job j
  WHERE d.jobid = j.jobid AND j.jobname LIKE 'barberos-auto-close%' AND d.start_time < now() - interval '30 days'
$$);
