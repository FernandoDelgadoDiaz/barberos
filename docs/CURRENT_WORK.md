# Barberos — Endurecimiento precomercial

## Estado (22/12/2026)
Rama `fix/precommercial-hardening`, creada desde master `a81f602`. Sin fusionar ni publicar. Ninguna migración aplicada en producción. No se crearon datos de prueba en producción ni se modificaron variables de entorno.

La fuente de verdad de la auditoría (hallazgos R-n / P-n, evidencia y registro de auditores) es el documento privado compartido. Este archivo es el resumen público.

Próxima acción: **Auditoría independiente de OpenAI antes de autorizar publicación.**

## Qué cambia (un commit por problema)
- **P-3 — Altas incompletas.** Si el alta falla a mitad de camino, se borra todo lo creado (catálogo, perfil, barbería, usuario), se comprueba cada paso de limpieza y, si alguno falla, el mensaje pide escribir a soporte en vez de reintentar. Un reintento después de una limpieza completa funciona.
- **R-7 — Precios.** Mínimo $0,01 y hasta dos decimales, con la misma regla en el alta, en Servicios y en el servidor (`src/utils/money.ts`).
- **R-3 / R-4 — Alta.** Contraseña (8 a 72 caracteres) y correo validados también en el servidor. Freno sin servicios pagos: campo trampa invisible y tope global de altas por hora.
- **P-4 — Comisiones.** El cálculo cuenta los tramos por turno (así funciona hoy en producción). El interruptor de "reinicio diario / acumulativo" no cambiaba nada; se reemplazó por un texto que explica el funcionamiento real. No se cambió el cálculo ni el valor guardado. Un modelo acumulativo real queda para una decisión comercial aparte.
- **P-5 — Redondeo.** Cada atención se reparte en centavos enteros (`src/utils/commissionSplit.ts`): barbero redondeado al centavo, dueño = resto, reparto entre servicios por mayor resto. Barbero + dueño = cobrado y las líneas suman exactamente el total. Migración nueva (sin aplicar) para que "Anular" recalcule con la misma regla. No se recalcula ninguna operación histórica.
- **P-6 — Verificación de correo del dueño nuevo.** Implementada y desactivada por defecto. Se activa con `OWNER_EMAIL_VERIFICATION=required` en Netlify, después de configurar SMTP propio en Supabase. Incluye reenvío desde el alta y desde el login. Las cuentas existentes ya están confirmadas.
- **Comercial.** Migración (sin aplicar) que lleva la prueba gratuita a 15 días solo para barberías nuevas. Pendiente de aprobación.
- **P-7 — Términos y privacidad.** Páginas `/terminos` y `/privacidad` en **borrador sin revisión jurídica**, con los datos del responsable sin completar. Aceptación obligatoria en el alta; el servidor guarda versión y fecha en la cuenta del dueño.
- **P-2.** Se trata por un canal privado (ver documento compartido).

## Migraciones nuevas (ninguna aplicada)
- `20261222090000_void_attention_cents.sql` — anulación con reparto en centavos.
- `20261222110000_trial_15_days_new_tenants.sql` — prueba de 15 días para altas nuevas (requiere aprobación comercial).

## Barbería en producción
- Precios en pesos enteros y reglas 50/50 y 100/0: el reparto nuevo da exactamente los mismos importes. Se comprobó sobre sus 2.054 líneas de servicio reales (solo lectura): ninguna diferencia.
- No cambian sus usuarios, turnos, historial, ventas, productos, precios, comisiones, prueba ni suscripción.

## Pruebas
Batería completa del CI en local: lógica, handlers con Supabase simulado, SQL en Postgres descartable, build, lint y E2E en navegador (móvil y escritorio). Nuevas: `test-commission-split`, `test-trial-default-sql` y escenarios agregados en alta, caja, anulación y E2E de onboarding.
