-- Apaga el cierre automático para TODAS las barberías. No toca turnos ni importes.
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname IN ('barberos-auto-close', 'barberos-auto-close-history');
