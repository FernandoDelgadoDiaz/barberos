-- Foto de SOLO LECTURA de los objetos que tocan las migraciones de la publicación.
-- Se corre antes de intervenir, después de cada ensayo con ROLLBACK y después de
-- cada reversión: la reversión es correcta si la foto vuelve a ser idéntica.
-- No lee datos de clientes.
SELECT 'function' AS kind, p.proname AS name,
       md5(pg_get_functiondef(p.oid)) AS definition_md5,
       coalesce(p.proacl::text, '') AS acl, p.prosecdef::text AS security_definer,
       pg_get_userbyid(p.proowner) AS owner
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('void_attention', 'enforce_signup_hourly_cap')
UNION ALL
SELECT 'trigger', t.tgname, md5(pg_get_triggerdef(t.oid)), t.tgenabled::text, '', ''
FROM pg_trigger t
WHERE NOT t.tgisinternal AND t.tgrelid = 'public.tenants'::regclass
UNION ALL
SELECT 'default', c.table_name || '.' || c.column_name, coalesce(c.column_default, ''), '', '', ''
FROM information_schema.columns c
WHERE c.table_schema = 'public' AND c.table_name = 'tenants' AND c.column_name = 'trial_days'
ORDER BY 1, 2;
