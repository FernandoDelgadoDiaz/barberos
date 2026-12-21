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
