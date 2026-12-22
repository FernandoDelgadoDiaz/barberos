-- R-8: copia EXACTA de la función de anulación vigente, para revertir
-- 20261222090000_void_attention_cents.sql. SOLO LECTURA.
--
-- Correr en T0, antes de aplicar nada, y guardar el resultado (una sola celda,
-- restore_sql) en un lugar privado: no se sube al repositorio. Para revertir,
-- ejecutar ese texto completo como una sola consulta. Restaura la definición
-- tal como está en la base (no la del archivo de migración, que difiere en
-- comentarios), el propietario y los permisos. La huella posterior
-- (snapshot.sql) tiene que ser idéntica a la de T0.
WITH f AS (
  SELECT p.oid, p.proowner, p.proacl
  FROM pg_proc p
  WHERE p.oid = 'public.void_attention(uuid,uuid,text)'::regprocedure
),
grants AS (
  SELECT string_agg(
           format('GRANT %s ON FUNCTION public.void_attention(uuid,uuid,text) TO %s%s;',
                  a.privilege_type,
                  CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(a.grantee)) END,
                  CASE WHEN a.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END),
           E'\n' ORDER BY a.ord) AS sql
  FROM f, aclexplode(coalesce(f.proacl, acldefault('f', f.proowner)))
         WITH ORDINALITY AS a(grantor, grantee, privilege_type, is_grantable, ord)
  WHERE a.grantee <> f.proowner
)
SELECT
  pg_get_functiondef(f.oid) || E';\n'
  || format('ALTER FUNCTION public.void_attention(uuid,uuid,text) OWNER TO %I;', pg_get_userbyid(f.proowner)) || E'\n'
  -- Quita los permisos que haya en el momento de revertir (salvo el del propietario)...
  || $do$DO $r$ DECLARE g record; BEGIN
  FOR g IN SELECT DISTINCT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(a.grantee)) END AS who
    FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    WHERE p.oid = 'public.void_attention(uuid,uuid,text)'::regprocedure AND a.grantee <> p.proowner
  LOOP EXECUTE format('REVOKE ALL ON FUNCTION public.void_attention(uuid,uuid,text) FROM %s', g.who); END LOOP;
END $r$;$do$ || E'\n'
  -- ...y vuelve a dar exactamente los de T0, en el mismo orden.
  || coalesce(grants.sql, '') AS restore_sql
FROM f, grants;
