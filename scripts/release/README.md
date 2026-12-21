# Publicación de `fix/precommercial-hardening`

Procedimiento para publicar en producción. Nada de esto se ejecuta sin la
autorización expresa de Fernando. Lo comprueba, en un Postgres descartable,
`scripts/test-release-rehearsal-sql.mjs`, que corre en el CI.

## Tres operaciones distintas

| Operación | Cómo | Resultado |
|---|---|---|
| **Ensayo** | `BEGIN;` + el archivo + comprobaciones + `ROLLBACK;` en una sola sesión del SQL Editor | Nada queda aplicado. La foto (`snapshot.sql`) es idéntica antes y después. |
| **Aplicación definitiva** | El archivo completo como **una sola consulta** (SQL Editor → Run, o `apply_migration`) | Es atómica: si falla una sentencia no queda nada. |
| **Reversión** | El `revert-*.sql` correspondiente, también como una sola consulta | La foto vuelve a ser idéntica a la tomada antes de aplicar. |

Las migraciones pendientes no traen `BEGIN`/`COMMIT` propios. Un archivo que
los tenga, ensayado dentro de `BEGIN ... ROLLBACK`, queda aplicado igual: su
`COMMIT` cierra la transacción del ensayo y el `ROLLBACK` final ya no tiene
nada que deshacer. El CI rechaza cualquier migración pendiente que los traiga.
Con `psql -f` usar siempre `--single-transaction`: sin esa opción cada
sentencia se confirma por separado.

## Componentes y orden

| # | Componente | Depende de | Reversión |
|---|---|---|---|
| 1 | `20261222090000_void_attention_cents` (anulación en centavos) | — | `revert-void-attention-cents.sql` |
| 2 | Código nuevo (fusión del PR, despliegue de Netlify) | — | Netlify → Deploys → publicar el deploy anterior |
| 3 | `20261223090000_signup_hourly_cap` (tope de altas por hora) | **2 verificado** | `revert-signup-hourly-cap.sql` |
| 4 | Migración privada del catálogo (P-2) | 2 verificado | Ver Notion (privado) |
| 5 | `20261222110000_trial_15_days_new_tenants` | **autorización comercial** | `revert-trial-15-days.sql` |

Por qué este orden:

- **3 después de 2.** El servidor anterior, si el tope rechaza un alta y además
  falla el borrado de la cuenta recién creada, deja una cuenta sin barbería y
  sin referencia de soporte. El servidor nuevo responde 429, o 500 con una
  referencia marcada en la cuenta (`test-create-tenant-transport.mjs`). Por la
  misma razón, **al revertir se quita el tope antes de volver al código anterior**.
- **1 y 2 juntos, en la ventana.** La función nueva tiene la misma firma, los
  mismos permisos (solo `service_role`) y devuelve lo mismo, así que el código
  anterior puede usarla. Con importes enteros y porcentajes como los de La
  Barbería (50 % y 100 %), los dos cálculos dan el mismo resultado
  (`test-void-attention-sql.mjs`, escenario "La Barbería (pesos enteros)"). Se aplican
  sin anulaciones en el medio, para que todo lo posterior use el mismo cálculo.
- **4 aparte.** Cambia solo lecturas. Se aplica y se verifica por separado
  para que, si algo falla, se sepa qué lo causó.
- **5 solo con autorización.** Cambia el valor por defecto para altas nuevas.
  No toca a las barberías existentes.

## Paso a paso

**0. Preparación (sin cambios en producción)**
- Ventana sin actividad: fuera del horario de La Barbería y sin turnos
  abiertos. Si hay un turno abierto, coordinar antes con el dueño. No se cierra
  ningún turno desde la base.
- Respaldo: en Supabase → Database → Backups, confirmar que existe uno de las
  últimas 24 horas. Si el plan no tiene respaldos descargables, hacer
  `supabase db dump --data-only` y `supabase db dump` (schema) con la
  contraseña de la base. Ninguna migración modifica datos: el respaldo cubre
  un error humano, no un paso previsto.
- Línea base: correr `snapshot.sql` (y la foto privada de P-2) y guardar el
  resultado. Anotar la hora T0, el deploy publicado de Netlify y los totales de
  La Barbería (atenciones, turnos abiertos, suma de ganancias).
- Ensayo: cada migración con `BEGIN; ... ROLLBACK;`. Después de cada una,
  `snapshot.sql` tiene que dar exactamente la línea base.

**1. Anulación en centavos.** Aplicar como una sola consulta. Verificar:
`pg_get_functiondef` contiene `v_total_cents`, y permisos `service_role=X` solamente.

**2. Código.** Fusionar el PR y esperar el deploy de producción. Verificar sin
escribir datos: inicio, `/login`, `/register` (sin casilla de términos mientras
no estén aprobados), `create-tenant` con cuerpo vacío → 400,
`log-service` y `void-attention` sin sesión → 401. Ingreso real del dueño y de
un barbero de La Barbería, solo lectura de paneles.

**3. Tope de altas.** Aplicar. Verificar que el trigger existe y que la
función no es invocable por `anon` ni `authenticated`.

**4. P-2.** Según el procedimiento privado. Verificar que la caja del barbero
sigue mostrando los servicios.

**5. Prueba de 15 días.** Solo con autorización.

**6. Después.** Mirar la primera atención real de La Barbería: totales y
reparto como antes (cuarta atención al 100 % para el barbero).

Tiempo estimado de intervención: 45 a 60 minutos, más la observación de la
primera atención real.

## Reversión

En orden inverso, solo lo aplicado:

1. `revert-trial-15-days.sql` (si se aplicó 5). Las barberías creadas con 15
   días conservan su fecha.
2. P-2: su reversión privada.
3. `revert-signup-hourly-cap.sql`. **Siempre antes de volver al código anterior.**
4. Código: Netlify → Deploys → publicar el deploy anterior. Es inmediato y no
   requiere tocar git.
5. `revert-void-attention-cents.sql`.

Después de revertir, `snapshot.sql` tiene que coincidir con la línea base.

**Operaciones reales hechas mientras tanto.** Ningún componente cambia
columnas ni tablas: lo que el código nuevo registró (turnos, atenciones,
productos, anulaciones) lo lee igual el código anterior y no se deshace. Las
altas de barberías del intervalo quedan creadas. Para revisarlas, listar las
filas con `created_at >= T0` en `appointments`, `shifts`, `voided_attentions`
y `tenants`, y conservar esa lista junto con la hora de la reversión.
