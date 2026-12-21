# Barberos — Endurecimiento precomercial

## Estado (21/12/2026, segunda pasada)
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
- **P-7 — Términos y privacidad.** Páginas `/terminos` y `/privacidad` en **borrador sin revisión jurídica**, con los datos del responsable sin completar. Aceptación obligatoria en el alta; el servidor guarda versión y fecha en la cuenta del dueño.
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
