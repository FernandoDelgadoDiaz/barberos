# Verificación de correo del dueño (P-6): configuración y prueba

Estado: implementada y **desactivada**. Mientras `OWNER_EMAIL_VERIFICATION`
no valga `required` en Netlify, el alta queda confirmada como hoy. Las cuentas
existentes ya están confirmadas y no las afecta.

## 1. Correo saliente (Supabase → Authentication → Emails → SMTP Settings)

El correo integrado de Supabase sirve solo para pruebas: tiene un límite de
pocos envíos por hora y puede ir a spam. Antes de activar la verificación hace
falta un SMTP propio. Lo decide y lo contrata Fernando (hay planes gratuitos
con límites diarios). Datos a cargar:

- Host, puerto (587 con STARTTLS) y usuario/contraseña del proveedor.
- Remitente: una dirección de un dominio propio, por ejemplo `no-responder@<dominio>`.
- En el DNS del dominio: los registros SPF y DKIM que indique el proveedor.
  Sin ellos, el correo termina en spam.

## 2. Plantillas en español (Authentication → Emails → Templates)

**Confirm signup.** Asunto: `Confirmá tu correo para empezar a usar Barberos`.

```html
<p>Hola:</p>
<p>Recibimos el alta de tu barbería en Barberos. Para activar tu cuenta, confirmá tu correo:</p>
<p><a href="{{ .ConfirmationURL }}">Confirmar mi correo</a></p>
<p>Si no fuiste vos, ignorá este mensaje.</p>
```

**Reset password**, para cuando exista la recuperación por correo. Asunto:
`Cambiá tu contraseña de Barberos`. El cuerpo es el mismo, con el texto
"Para elegir una contraseña nueva, entrá acá:".

## 3. Redirecciones (Authentication → URL Configuration)

- Site URL: `https://aliadaapps.com`
- Redirect URLs: `https://aliadaapps.com/**` y, para probar en la vista previa,
  `https://deploy-preview-*--barberos-app.netlify.app/**`

El reenvío (`src/utils/emailVerification.ts`) usa el origen de la página
actual, así que funciona en producción y en la vista previa.

## 4. Prueba antes de activar

Sin altas de prueba en producción y con una casilla de Fernando:

1. Con el SMTP configurado, enviar desde Supabase un correo de prueba a esa
   casilla, o usar el reenvío de la pantalla de login con una cuenta propia ya
   existente. Comprobar que llega, que no va a spam y que el enlace abre
   `aliadaapps.com`.
2. Activar `OWNER_EMAIL_VERIFICATION=required` y volver a desplegar. Conviene
   hacerlo primero en un deploy de vista previa con un proyecto de Supabase de
   prueba, si se crea uno.
3. Un alta real (la primera barbería comercial, o una de Fernando) muestra
   "Revisá tu correo". El enlace confirma la cuenta y el login funciona.
4. Si algo falla, quitar la variable y volver a desplegar: las altas vuelven a
   quedar confirmadas al instante.

## 5. Recuperación de acceso

Hoy la aplicación no tiene "Olvidé mi contraseña":

- **Barberos:** el dueño cambia su contraseña desde Equipo.
- **Dueño:** la restablece el administrador. Agregar la recuperación por
  correo es una funcionalidad nueva y queda fuera de este alcance. Con SMTP
  propio, su plantilla ya está lista (punto 2).
