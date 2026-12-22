# Barberos — Endurecimiento precomercial

## Estado (22/12/2026, `feature/automatic-shift-close`: P-11 y cierre automático)
**El PR #31 ya está en producción** desde el 22/12/2026 (`a0abac4`, con `void_attention_cents` y `signup_hourly_cap` aplicadas; la prueba de 15 días no). Lo que sigue es de esta rama, creada desde `866c90a` y al día con `a0abac4`: con PR abierto, sin fusionar ni publicar; sus migraciones no están aplicadas y el programador no está activado. Detalle técnico, publicación y reversión: `docs/AUTO_CLOSE.md`.

- **P-11 · Turno en cero.** Cerrar el día antes que el turno dejaba el turno en $0. Ahora hay una sola función que suma las ventas guardadas, cuenta las que ya cerró el día y no reescribe un turno cerrado. Repetir el cierre del día tampoco reemplaza el resumen por ceros. Las comisiones no se recalculan.
- **Pantallas del barbero.** "Mi día" y "Mi Resumen" siguen contando las ventas después de cerrar el día. Al volver a la app se comprueba el turno antes de permitir otra venta.
- **Cierre automático.** Configurable por barbería (activado, hora, tiempo sin uso) y apagado por defecto. Corre dentro de la base con Supabase Cron, sin direcciones públicas ni claves. Si los importes no coinciden, el turno queda abierto y el dueño ve un aviso en Inicio.
- **Revisión propia posterior a `a7e3cdd` (no reemplaza una auditoría independiente).** R-14: un aviso sin resolver podía desaparecer del Inicio del dueño entre muchos cierres nuevos. R-15: si el turno se cerraba solo antes de medianoche, no se podía abrir otro ese día. R-16: faltaba un índice y la tarea se volvía lenta con mucho volumen. R-17: faltaban dos permisos en el script que enciende el programador. R-18: sin horario del local cargado, el cierre automático podía cerrar con el local abierto; ahora no cierra y avisa. Los cinco, corregidos y probados.
- **Migraciones nuevas, sin aplicar:** `20261224090000_shift_close_core.sql` y `20261224100000_auto_close_shifts.sql`. Van antes que el código de esta rama.

Próxima acción: **publicar esta rama el 23/12/2026 con el local cerrado, respaldo confirmado y el cierre automático apagado** (autorizado por Fernando). No tuvo auditoría independiente: hubo dos revisiones propias. Hasta publicarla, en producción hay que cerrar primero el turno y después el día.

## Estado anterior (22/12/2026, cierre técnico definitivo)
Sobre la auditoría final de OpenAI a `b172421`. Sin fusionar ni publicar; ninguna migración aplicada. Después de esto el desarrollo queda congelado hasta la publicación autorizada.

- **R-8 · Reversión exacta de la anulación.** En producción la función se aplicó sin los comentarios del archivo, así que reaplicar la migración original deja otra huella. Ahora se toma en T0 una copia exacta, solo lectura (`scripts/release/capture-void-attention.sql`), con definición, propietario y permisos, y se guarda en privado. Es la reversión. El ensayo parte de la huella de producción y comprueba que la copia la restaura, también si cambiaron el propietario o los permisos.
- **R-9 · Consulta del intervalo.** `voided_attentions` usa `voided_at`. Las consultas de control (`baseline.sql`, `interval-check.sql`, `snapshot.sql`) se verificaron por lectura en producción.
- **P-7 · Versiones legales.** La versión es `<fecha>+<huella del texto>`: no se puede cambiar el texto sin cambiar la versión. Cada versión guarda su texto en `src/legal/history/`, y lo que ya está en master no se borra ni se edita. Los términos siguen sin publicarse hasta tener los datos legales y la autorización.

## Estado anterior (22/12/2026, cierre previo a publicación)
Sobre la auditoría de OpenAI al PR #31 (`36747ad`). Sin fusionar ni publicar; ninguna migración aplicada.

- **Ensayo de migraciones.** Un archivo con `BEGIN`/`COMMIT` propios, ensayado dentro de `BEGIN ... ROLLBACK`, queda aplicado igual (reproducido en PostgreSQL 17). La migración pendiente de anulación en centavos ya no los trae; el CI rechaza cualquier migración pendiente que los tenga. `scripts/release/` tiene la foto de solo lectura y la reversión de cada migración, y `test-release-rehearsal-sql` comprueba que el ensayo no deja rastro, que la aplicación es atómica y que la reversión deja la foto idéntica. El CI pasa a PostgreSQL 17, la versión de producción.
- **Orden de publicación.** `scripts/release/README.md`: el tope de altas se activa solo con el servidor nuevo verificado y se quita antes de volver al código anterior, porque el servidor anterior puede dejar una cuenta sin referencia de soporte (reproducido con el SDK real). Incluye respaldo, línea base, ventana, reversión de cada componente y qué pasa con las operaciones reales del intervalo.
- **P-7.** Textos reescritos según el funcionamiento real, sin corchetes. Mientras falten los datos del prestador o la aprobación de Fernando, las páginas no se publican y el alta no pide aceptar nada, como hoy en producción. Con los datos completos y aprobados, la aceptación es obligatoria y se registra la versión. Cada cambio de texto exige una versión nueva (`test-legal`).
- **P-6.** Sigue apagada. Procedimiento de SMTP, plantillas, redirecciones y prueba en `docs/EMAIL_VERIFICATION_SETUP.md`.
- **P-10.** El único hueco de numeración de La Barbería (5/12, atenciones 1, 2, 4 y 5) viene de una atención repetida que se borró a mano, a pedido del dueño, antes de que existiera "Anular". No se modifica el historial.

## Estado anterior (21/12/2026, cuarta pasada: P-3, verificación tardía)
Sobre la auditoría final de `9840fec`: corregido solo el caso pendiente de P-3. Sin fusionar ni publicar; ninguna migración aplicada.

- Después de un alta incierta, el servidor consulta la cuenta por id y marca del intento hasta dos veces, con una espera entre ambas. Si la confirma, completa el alta una sola vez. Si no puede confirmarla, entrega un código de soporte y no afirma que no se guardó nada: una consulta negativa no prueba que la cuenta no exista.
- Pruebas con el SDK real: escritura tardía con primera consulta negativa, 404 genérico, sus versiones persistentes y validación 422.

## Estado anterior (21/12/2026, tercera pasada: solo P-3)
Tercera pasada sobre la auditoría independiente del 21/12 a `caa46ed`: se corrigió únicamente P-3 y sus dos errores de pantalla. Los demás puntos aprobados no se tocaron. Sin fusionar ni publicar; ninguna migración aplicada en producción.

- **P-3 — Respuesta de Auth perdida.** Con el SDK real, un error de red o un 502/503/504 al crear la cuenta no es una excepción sino un error "reintentable", y la cuenta puede existir. Ahora el servidor solo da por rechazado un error 4xx de Auth; ante un resultado incierto consulta la cuenta por el id que generó y exige la marca del intento: si es la suya, completa el alta; si no existe, informa que no se guardó nada; si no puede confirmarlo, muestra un código para soporte sin borrar nada. Nunca se busca ni se borra por correo o enlace.
- **Pantalla de alta.** Correo ya registrado: queda en el paso de la cuenta con los datos y ofrece ir al ingreso o a soporte. Enlace ocupado: vuelve al paso del enlace. Resultado incierto: muestra el código y un enlace a soporte que lo incluye.
- **Pruebas.** `scripts/test-create-tenant-transport.mjs` usa `@supabase/supabase-js` real con `fetch` simulado (sin loader), en CI. E2E de alta con los tres casos.

## Estado anterior (21/12/2026, segunda pasada)
Rama `fix/precommercial-hardening`, creada desde master `a81f602`. Segunda pasada sobre la auditoría independiente del 21/12 (P-3, R-4, R-7, P-5, R-6, P-6 y marca). Sin fusionar ni publicar. Ninguna migración aplicada en producción. No se crearon datos de prueba en producción ni se modificaron variables de entorno.

La fuente de verdad de la auditoría (hallazgos R-n / P-n, evidencia y registro de auditores) es el documento privado compartido. Este archivo es el resumen público.

Próxima acción: **Auditoría independiente de OpenAI antes de autorizar publicación.**

## Qué cambia (un commit por problema)
- **P-3 — Altas incompletas.** Si el alta falla a mitad de camino, se borra todo lo creado (catálogo, perfil, barbería, usuario), se comprueba cada paso de limpieza y, si alguno falla, el mensaje pide escribir a soporte en vez de reintentar. Un reintento después de una limpieza completa funciona.
  - Segunda pasada: el servidor asigna los ids de la cuenta y de la barbería **antes** de escribir, así que una escritura que se guardó pero cuya respuesta se perdió también se deshace, siempre por id (nunca por correo ni por enlace). La cuenta guarda el código del intento; si la limpieza no se completa, la respuesta lo incluye para soporte. Correo ya registrado: 409 con guía.
- **R-7 — Precios.** Mínimo $0,01 y hasta dos decimales, con la misma regla en el alta, en Servicios y en el servidor (`src/utils/money.ts`). Segunda pasada: la caja (`log-service`) aplica la misma regla al precio, la propina y el importe suelto; 0,005 o 1,001 se rechazan en vez de redondearse.
- **R-3 / R-4 — Alta.** Contraseña (8 a 72 caracteres) y correo validados también en el servidor. Freno sin servicios pagos: campo trampa invisible y tope global de altas por hora. Segunda pasada: el tope pasa a ser estricto con un trigger en la base que serializa las altas (migración sin aplicar); hasta aplicarla, el control previo es aproximado.
- **P-4 — Comisiones.** El cálculo cuenta los tramos por turno (así funciona hoy en producción). El interruptor de "reinicio diario / acumulativo" no cambiaba nada; se reemplazó por un texto que explica el funcionamiento real. No se cambió el cálculo ni el valor guardado. Un modelo acumulativo real queda para una decisión comercial aparte.
- **P-5 — Redondeo.** Cada atención se reparte en centavos enteros (`src/utils/commissionSplit.ts`): barbero redondeado al centavo, dueño = resto, reparto entre servicios por mayor resto. Barbero + dueño = cobrado y las líneas suman exactamente el total. Migración nueva (sin aplicar) para que "Anular" recalcule con la misma regla. No se recalcula ninguna operación histórica. Segunda pasada: la migración calcula en numeric (sin desborde con importes grandes) y desempata por orden de carga, igual que la caja.
- **P-6 — Verificación de correo del dueño nuevo.** Implementada y desactivada por defecto. Se activa con `OWNER_EMAIL_VERIFICATION=required` en Netlify, después de configurar SMTP propio en Supabase. Incluye reenvío desde el alta y desde el login. Las cuentas existentes ya están confirmadas. Segunda pasada: el éxito del alta se muestra sin esperar el envío del correo.
- **Comercial / R-6.** Migración (sin aplicar) que lleva la prueba gratuita a 15 días solo para barberías nuevas. Pendiente de aprobación. Segunda pasada: la pantalla corta la prueba en el instante guardado y no al inicio del día del vencimiento; la regla de suscripciones pagas no cambia.
- **Marca.** Todo lo que ve el usuario dice Barberos (portada, ingreso, panel, título, manifiesto y textos legales). El dominio no cambia.
- **P-7 — Términos y privacidad.** Ver el estado del 22/12: no se publican ni se exigen hasta tener los datos del prestador y la aprobación.
- **P-2.** Se trata por un canal privado (ver documento compartido).

## Migraciones nuevas (ninguna aplicada)
- `20261222090000_void_attention_cents.sql` — anulación con reparto en centavos.
- `20261222110000_trial_15_days_new_tenants.sql` — prueba de 15 días para altas nuevas (requiere aprobación comercial).
- `20261223090000_signup_hourly_cap.sql` — tope estricto de altas por hora (trigger con lock de transacción).

## Barbería en producción
- Precios en pesos enteros y reglas 50/50 y 100/0: el reparto nuevo da exactamente los mismos importes. Se comprobó sobre sus 2.054 líneas de servicio reales (solo lectura): ninguna diferencia.
- No cambian sus usuarios, turnos, historial, ventas, productos, precios, comisiones, prueba ni suscripción.

## Pruebas
Batería completa del CI en local: lógica, handlers con Supabase simulado, SQL en Postgres descartable, build, lint y E2E en navegador (móvil y escritorio). Nuevas: `test-commission-split`, `test-trial-default-sql` y escenarios agregados en alta, caja, anulación y E2E de onboarding. Segunda pasada: `test-signup-cap-sql`, `test-access-state` (con zona horaria de Argentina), `test-brand`, pérdida de respuesta en las cuatro escrituras del alta, límites de precio en caja, extremo numérico en la anulación y E2E de envío de correo demorado o fallido.
