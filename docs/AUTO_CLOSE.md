# Cierre de turnos: P-11 y cierre automático

## Por qué existe
**P-11.** El cierre del día pasa las ventas de `completed` a `closed`, y el cierre de turno sumaba solo `completed`. En ese orden, el turno quedaba en cero. Repetir el cierre del día también reemplazaba el resumen por ceros.

**Cierre automático.** Si alguien se va sin cerrar su turno, Barberos lo cierra de madrugada con las ventas y comisiones ya registradas, aunque los celulares estén apagados. Cada barbería lo activa desde Configuración; viene apagado.

## Una sola cuenta
`shift_settlement()` es el único lugar que suma un turno. **Suma líneas guardadas; nunca recalcula comisiones.** La usan el cierre manual, el automático y la simulación.

| Función | Qué hace | Quién la llama |
|---|---|---|
| `shift_settlement` | Totales, cobro en curso e inconsistencias de un turno | Solo las demás funciones |
| `close_shift` | Cierra una vez. Un turno ya cerrado se devuelve sin tocarlo | `close-shift.ts` y la tarea |
| `close_day` | Recalcula el día con todas las líneas válidas. Sin líneas, no toca el resumen | `close-day.ts` |
| `guard_shift_open` | Trigger: ninguna venta entra en un turno cerrado | Base |
| `auto_close_evaluate` | Decide un turno y explica por qué. Solo lee | Simulación y tarea |
| `auto_close_preview` | Simulación. `STABLE`: Postgres le impide escribir | SQL Editor |
| `auto_close_run` | La tarea programada | Supabase Cron |

El cierre de turno no crea ni modifica resúmenes diarios. Las ventas conservan su fecha: `closed_at` guarda la hora real del cierre y `close_source`, si fue `manual` o `auto`.

## Cuándo se cierra solo
La hora de cierre es **la primera vez que el reloj del local la marca después de abrir el turno**. Un turno abierto pasada esa hora vence al día siguiente: por eso no se cierra uno nuevo por error.

| Situación | Decisión | Motivo |
|---|---|---|
| Ya está cerrado | Nada | `already_closed` |
| Barbería inactiva o función apagada | Nada | `tenant_inactive`, `disabled` |
| Todavía no es la hora | Espera | `not_due` |
| La hora configurada cae con el local abierto | Queda abierto y avisa | `invalid_schedule` |
| Zona horaria desconocida | Queda abierto y avisa | `invalid_timezone` |
| Cobro a medio guardar (últimos 2 minutos) | Espera | `charge_in_progress` |
| Venta, pausa o reanudación reciente | Espera | `recent_activity` |
| Los importes no coinciden | Queda abierto y avisa | `economic_inconsistency` |
| Falla inesperada | Queda abierto, avisa y reintenta | `internal_error` |
| Todo en orden | **Cierra** | `forgotten_shift` |

Ejemplo con cierre a las 02:00 y 90 minutos: última venta 00:45, cierre desde las 02:15.

Un turno pausado también se cierra: la pausa cuenta como actividad. Los avisos aparecen en el Inicio del dueño y se van solos cuando el turno se cierra. Con el cierre automático activado, quien abrió turno después de medianoche puede abrir el de la jornada siguiente el mismo día calendario; si está apagado, sigue habiendo un turno por día. Si el turno de hoy lo cerró el sistema (por ejemplo, a las 23:00) y llega otro cliente, se puede abrir uno nuevo; si lo cerró la persona, no. El turno nuevo empieza su propio conteo de atenciones, como cualquier turno.

**Cierre manual con inconsistencias:** se permite, como siempre. Suma lo guardado y deja el detalle en el registro del servidor.

## Simultaneidad
- Cierres, ventas, pausas y anulaciones bloquean la fila del turno. El que llega segundo ve el estado nuevo.
- La tarea decide con el turno ya bloqueado. Si alguien lo está usando, lo deja para la próxima ejecución.
- Dos ejecuciones a la vez: la segunda no hace nada (`pg_try_advisory_xact_lock`).
- Cada turno va en su propia subtransacción: un error no frena a los demás.
- Una venta rechazada por turno cerrado responde 409 `SHIFT_NOT_OPEN`, no guarda nada y la pantalla lo dice. Al volver a la app, el turno se comprueba antes de permitir otra venta.

## Por qué Supabase Cron
| Opción | A favor | En contra |
|---|---|---|
| **Supabase Cron** (elegida) | Corre dentro de la base: sin red, sin claves y sin dirección pública. Atómica. Incluida en el plan | Hay que habilitar la extensión `pg_cron` |
| Netlify Scheduled Functions | Ya usamos Netlify | Suma red y `service_role`; consume invocaciones; si se corta a mitad, depende de un reintento |
| Servicio externo | Ninguna ventaja acá | Exige una dirección pública y otra cuenta |

**Consumo:** 96 ejecuciones por día, de milisegundos, más una limpieza diaria del historial (30 días). Mientras nadie lo active, no recorre ningún turno. No agrega gastos.

**Ejecución perdida:** no importa. La condición es "ya pasó la hora", así que la siguiente cierra lo pendiente.

## Publicación
Requiere autorización expresa de Fernando y el PR #31 ya publicado (`scripts/release/README.md`), porque esta rama sale de ahí. Con el local cerrado y sin turnos abiertos.

1. Respaldo de menos de 24 h. Anotar T0, el deploy publicado y el resultado de `baseline.sql` y `snapshot.sql`.
2. Ensayar en una sola consulta: `BEGIN;` + las dos migraciones + `ROLLBACK;`. `snapshot.sql` tiene que dar lo mismo que antes.
3. Aplicar `20261224090000_shift_close_core.sql` y después `20261224100000_auto_close_shifts.sql`. **Antes que el código:** el servidor nuevo las necesita, y el anterior funciona con ellas.
4. Publicar el código. Verificar sin escribir datos: carga el ingreso; `close-shift`, `close-day`, `open-shift` y `pause-shift` sin sesión responden 401; Configuración muestra "Cierre automático de turnos" apagado.
5. `baseline.sql` igual a T0, salvo actividad real. **P-11 ya está corregido y nada se cierra solo.**

Activación, otro día y con otra autorización:

6. `auto-close-scheduler-on.sql`. Nadie lo tiene activado: `auto_close_run()` devuelve todo en cero.
7. `auto-close-simulate.sql` con el id de la barbería, a la noche y con turnos reales abiertos. No escribe nada. Revisar cada decisión e importe.
8. `auto-close-activate.sql` **solo para La Barbería**: 02:00, 90 minutos, `America/Argentina/Rio_Gallegos`. Tiene que devolver una fila. El id está en el documento privado.
9. A la mañana siguiente, revisar:

```sql
SELECT kind, reason, issues, shift_started_at, total_services, total_revenue, created_at
FROM shift_close_events ORDER BY created_at DESC LIMIT 20;

SELECT status, return_message, start_time FROM cron.job_run_details
WHERE status <> 'succeeded' ORDER BY start_time DESC LIMIT 20;
```

## Apagar y revertir
| Alcance | Cómo | Efecto |
|---|---|---|
| Una barbería | El dueño, en Configuración | Inmediato |
| Todas | `auto-close-scheduler-off.sql` | Inmediato. No toca turnos ni importes |
| Todo el cambio | Los cuatro pasos de abajo, en orden | Vuelve al esquema anterior |

1. `auto-close-scheduler-off.sql`.
2. Publicar en Netlify el deploy anterior.
3. `revert-auto-close.sql`. Borra el registro de cierres automáticos: exportarlo antes si hace falta.
4. `revert-shift-close-core.sql`.

La extensión `pg_cron` puede quedar habilitada: sin tareas no hace nada. Los turnos cerrados conservan sus importes. Al revertir vuelve P-11: hasta corregirlo, cada barbero tiene que cerrar **primero el turno y después el día**.

## Pruebas
```bash
export PGTEST_URL=postgres://postgres:postgres@localhost:5432/postgres   # Postgres 17 descartable
node --import ./scripts/support/supabase-postgres-loader.mjs scripts/test-shift-close-sql.mjs
node scripts/test-auto-close-rules.mjs
VITE_SUPABASE_URL=https://e2e.supabase.test VITE_SUPABASE_ANON_KEY=e2e npx vite build --outDir dist-e2e
node scripts/e2e-shift-close.mjs dist-e2e
```

La primera usa los handlers reales y las migraciones reales sobre Postgres. Para ver P-11 fallar con el código anterior, extraer `netlify/` y `src/` de `866c90a` en una carpeta dentro del repositorio y correrla con `HANDLERS_DIR=<carpeta>/netlify/functions SKIP_MIGRATIONS=1 ONLY=P-11`.

## Límites conocidos
- El dueño no puede cerrar un turno ajeno desde el panel. Si uno queda abierto con aviso, se corrige la atención en Historial o lo cierra el barbero.
- Las barberías nuevas quedan en hora de Buenos Aires. Es la misma hora que Río Gallegos; otro país necesita cambiar `tenants.timezone`, sin pantalla por ahora.
- "Hoy" en los paneles y en el cierre del día sigue siendo el día calendario de Buenos Aires, como antes.
