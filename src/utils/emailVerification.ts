// P-6: verificación del correo del dueño nuevo. Se activa en el servidor con
// OWNER_EMAIL_VERIFICATION=required (create-tenant). Apagada, nada cambia.
// Las cuentas existentes ya están confirmadas y no se ven afectadas.
import { supabase } from '../config/supabase'

/** Supabase responde así cuando el correo de la cuenta todavía no se confirmó. */
export function isEmailNotConfirmed(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null
  return e?.code === 'email_not_confirmed' || /email not confirmed/i.test(e?.message ?? '')
}

/** Reenvía el correo de confirmación. Devuelve un mensaje para mostrar. */
export async function resendConfirmation(email: string, redirectPath: string): Promise<{ ok: boolean; message: string }> {
  let error: { status?: number; message: string } | null
  try {
    ({ error } = await supabase.auth.resend({
      type: 'signup',
      email: email.trim(),
      options: { emailRedirectTo: window.location.origin + redirectPath },
    }))
  } catch {
    // Sin conexión: nunca se propaga, la pantalla muestra el mensaje y el botón.
    error = { message: 'network' }
  }
  if (!error) return { ok: true, message: `Te enviamos un correo a ${email.trim()}. Abrí el enlace para confirmar tu cuenta y después ingresá.` }
  if (error.status === 429 || /rate limit|seconds/i.test(error.message)) {
    return { ok: false, message: 'Ya te enviamos un correo hace instantes. Esperá un minuto y volvé a intentar.' }
  }
  return { ok: false, message: 'No pudimos enviar el correo. Probá de nuevo en unos minutos.' }
}
