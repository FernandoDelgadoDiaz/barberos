# Barberos — Alta guiada de nuevas barberías

## Estado
Candidato aislado en rama feature/guided-registration. No fusionar a master ni publicar en Netlify hasta verificar build, interfaz y revisión independiente. La operación de los tenants existentes debe permanecer intacta.

## Alcance y arquitectura
- La ruta pública de registro guía a los nuevos dueños en cuatro pasos: negocio y horarios, servicios/precios/duración, comisiones y revisión, cuenta.
- Permite dueño administrador o que también trabaja como barbero; conserva los roles existentes y reutiliza works_as_barber/earning_mode.
- Las reglas son porcentajes fijos o tramos contiguos por atención. No se calcula ninguna comisión en el navegador; log-service sigue siendo la única autoridad de cálculo.
- El asistente conserva un borrador de configuración en sessionStorage, no guarda contraseñas, correo ni teléfono. El alta exitosa lo elimina. Nunca crea ventas de ejemplo.
- create-tenant recibe setup opcional, versionado y validado antes de cualquier escritura. Solo se usa al insertar un tenant nuevo, su dueño y su catálogo. El contrato anterior conserva los valores por defecto.
- Se reutilizan columnas ya existentes; no hay migraciones, cambios de RLS, suscripciones, login, turnos, ni cambios a las pantallas de operación de los tenants existentes.
- Tras el alta hay una guía para crear accesos de los barberos y registrar atenciones reales. El alta de equipo, productos y configuración avanzada sigue en los paneles originales.

## Pruebas locales
- 26 escenarios de alta con el handler real y Supabase simulado: modalidades del dueño, porcentajes fijos/tramos, validaciones de horarios/catálogo/reparto, compatibilidad anterior, colisiones, fallos de inserción y limpieza, aislamiento del tenant existente.
- Suite test-log-service-handler: aprobada sin tocar el handler de ventas (incluye tramos por turno, ventas de productos, propinas, dueño-barbero, aislamiento y rollback).
- Suite test-economic-scenarios: aprobada.
- La suite de alta quedó incorporada al CI existente.
- Pendientes: TypeScript/build completo (dependencias no instaladas y acceso al registro de paquetes restringido), lint, prueba de interfaz móvil/escritorio, integración en base desechable, revisión previa al merge. Ninguna de estas pruebas debe crear datos en producción.
- No se modificaron datos reales ni se inició un deploy.

## Próxima acción
Validar el candidato en entorno aislado con CI y prueba de interfaz; revisar registro, configuración resultante, acceso del dueño y del barbero, y verificar el flujo de ventas anterior. Luego decidir si incorporar una guía dentro del panel para agregar equipo y productos. No fusionar ni desplegar sin revisión y autorización.
Pendientes independientes: alinear duración de prueba gratuita con la oferta pública y revisar términos/privacidad. No se modificaron condiciones comerciales ni suscripciones.


## Etapa 2 — Guía del dueño (20/12/2026)
- Nueva ruta protegida /owner/setup, solo para rol owner, bajo los mismos guards de suscripción y prueba. Se accede por el enlace explícito de éxito de registro o desde Configuración, sin modificar el destino de ingreso normal. El enlace que se comparte con el equipo sigue siendo el habitual, sin flag de guía.
- Guía de servicios, equipo, productos opcionales y primera atención real. Consultas de solo lectura con tenant_id, RLS existente, manejo de error/reintento y cancelación. El dueño-barbero solo no necesita personal adicional. El avance se deriva de datos actuales, no de visitas a pantallas y no de datos persistidos localmente. La primera atención requiere un servicio completado con precio positivo; no cuentan productos solos ni anulaciones.
- Se reutilizan pantallas y funciones existentes. No se cambian caja, turnos, comisiones, catálogo, reglas de permisos, tablas, ni despliegue.
- 12 escenarios locales del helper de navegación y lecturas/progreso de la guía aprobados. Reejecutados: 26 de alta, todos los escenarios del handler de ventas y escenarios económicos, aprobados.
- Se agregó E2E de alta y guía con API interceptada, incluido el login normal, el dueño sin empleados, errores de lectura y mobile/desktop. Pendiente resultado de ejecución en CI, junto al build y lint. CI estándar de GitHub en repo público, sin despliegue, rama feature/guided-registration únicamente.
- Próxima acción: completar validación de CI y revisar la interfaz en una ejecución aislada. No merge/publish sin autorización. La guía no realiza cambios de configuración ni escribe ventas: lo hace el usuario en las pantallas originales.

### Validación CI inicial
- Run 50715514036, commit 43db86b: instalación, pruebas de lógica, SQL desechable, TypeScript/build y E2E de caja, actualización y persistencia de sesión: aprobados. La prueba E2E nueva abrió la guía pero no mostró el progreso esperado; se ajustó el simulador para exponer Content-Range vía CORS y dar diagnóstico de solicitudes si vuelve a fallar. Resultado de revalidación pendiente; no se afirma todavía que el flujo completo esté validado.
- Run 50716184038: build y lógica aprobados nuevamente. El E2E confirmó la guía de 390 px y progreso de 2 a 3; falló una aserción inmediata tras cambiar URL porque React aún no desmontaba la pantalla. Se ajustó la espera al desmontaje real del componente. Pendiente corrida completa.
