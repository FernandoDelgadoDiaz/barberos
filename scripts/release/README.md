# Publicación de `fix/precommercial-hardening`

Procedimiento para publicar en producción. Nada de esto se ejecuta sin la
autorización expresa de Fernando. Lo comprueba en un Postgres 17 descartable
`scripts/test-release-rehearsal-sql.mjs` (CI).

## Archivos

| Archivo | Para qué | Escribe |
|---|---|---|
| `snapshot.sql` | Foto de los objetos que cambian: huella, propietario y permisos de funciones, triggers y valor por defecto | No |
| `capture-void-attention.sql` | Copia **exacta** de la función de anulación vigente en T0, con propietario y permisos (R-8). Su resultado se guarda en privado y es la reversión del paso 1 | No |
| `baseline.sql` | Totales y descuadres por barbería | No |
| `interval-check.sql` | Filas registradas desde T0 (`created_at`; en `voided_attentions`, `voided_at`) | No |
| `revert-signup-hourly-cap.sql` | Reversión del tope de altas | Sí |
| `revert-trial-15-days.sql` | Reversión de la prueba de 15 días | Sí |

La función de anulación **no** se revierte desde el archivo de migración: en
producción se aplicó sin sus comentarios, así que volver a aplicar el archivo
deja otra huella (`c20fa907…` en lugar de `cf90a5f…`).

## Ensayo, aplicación y reversión

| Operación | Cómo | Resultado |
|---|---|---|
| **Ensayo** | `BEGIN;` + el archivo + comprobaciones + `ROLLBACK;`, en una sola sesión del SQL Editor | Nada queda aplicado: `snapshot.sql` da lo mismo antes y después |
| **Aplicación** | El archivo completo como **una sola consulta** (SQL Editor → Run) | Atómica: si falla una sentencia, no queda nada |
| **Reversión** | El texto de reversión como una sola consulta | `snapshot.sql` vuelve a ser idéntico a T0 |

Las migraciones pendientes no traen `BEGIN`/`COMMIT` propios (el CI lo
controla). Con `psql -f`, usar siempre `--single-transaction`.

## Lista para publicar

**Antes (sin cambios en producción)**
1. Autorización expresa de Fernando y ventana con el local cerrado (abre de 14 a 22 h AR; por ejemplo, de 10 a 13 h).
2. Cero turnos abiertos (`baseline.sql`). Si hay alguno, coordinar con el dueño: no se cierran turnos desde la base.
3. Respaldo: en Supabase → Database → Backups, uno de menos de 24 h. Si el plan no los tiene, `supabase db dump` (esquema) y `supabase db dump --data-only` con la contraseña de la base, guardados fuera del repositorio.
4. Anotar T0, el deploy publicado de Netlify y los resultados de `snapshot.sql`, `baseline.sql` y la foto privada de P-2.
5. Correr `capture-void-attention.sql` y guardar `restore_sql` en privado.
6. Ensayar cada migración con `BEGIN ... ROLLBACK`. Después de cada una, `snapshot.sql` tiene que dar lo mismo que en el punto 4.

**Publicación**
7. Aplicar `20261222090000_void_attention_cents.sql`. Verificar: la definición contiene `v_total_cents`, el propietario es `postgres` y los permisos son `{postgres=X/postgres,service_role=X/postgres}`.
8. Fusionar el PR #31 con *merge commit* y esperar el deploy de producción. Verificar sin escribir datos:
   - el inicio y `/login` cargan;
   - `/register` muestra el alta sin casilla de términos, y `/terminos` lleva al inicio;
   - `create-tenant` con cuerpo vacío responde 400;
   - `log-service` y `void-attention` sin sesión responden 401;
   - el dueño y un barbero de La Barbería entran y ven sus paneles.
9. Aplicar `20261223090000_signup_hourly_cap.sql`, solo después del punto 8. Verificar que el trigger existe y que la función no es invocable por `anon` ni `authenticated`.
10. Aplicar P-2 según el procedimiento privado. Verificar que la caja del barbero sigue mostrando los servicios.
11. `20261222110000_trial_15_days_new_tenants.sql`: solo con autorización comercial.
12. `baseline.sql` igual a T0, salvo la actividad real. Observar la primera atención real: reparto y cuarta atención al 100 % para el barbero.

Tiempo estimado: de 45 a 60 minutos, más la observación de la primera atención.

## Lista para revertir (en orden inverso, solo lo aplicado)

1. `revert-trial-15-days.sql`. Las altas creadas con 15 días conservan su fecha.
2. P-2: su reversión privada.
3. `revert-signup-hourly-cap.sql`. **Siempre antes de volver al código anterior**: el servidor anterior, si el tope rechaza un alta y además falla el borrado de la cuenta, deja una cuenta sin referencia de soporte.
4. Código: en Netlify → Deploys, publicar el deploy anterior anotado en el punto 4 (hoy `6b2928512fc0ed5f2be0f849`). Es inmediato.
5. Anulación: ejecutar el `restore_sql` guardado en el punto 5.
6. `snapshot.sql` igual a T0 (huella, propietario y permisos).
7. `interval-check.sql` con T0: guardar la lista de lo registrado mientras tanto. No se deshace nada, porque el código anterior usa las mismas columnas.

## Por qué este orden

- **Tope después del servidor nuevo, y antes que el código al revertir:** ver el punto 3 de la reversión.
- **Anulación en centavos y código juntos, en la ventana:** la función nueva tiene la misma firma, los mismos permisos y la misma respuesta. Con importes enteros y 50 % / 100 % da lo mismo que la anterior: escenario «La Barbería (pesos enteros)» de `test-void-attention-sql.mjs`. Se aplican sin anulaciones en el medio.
- **P-2 aparte:** solo cambia lecturas. Se aplica y se verifica por separado.

## Después de esta publicación

El cierre de turnos (P-11) y el cierre automático se publican aparte, con su propia autorización: orden, activación y reversión en `docs/AUTO_CLOSE.md`. Sus archivos en esta carpeta son `auto-close-*.sql`, `revert-auto-close.sql` y `revert-shift-close-core.sql`.
