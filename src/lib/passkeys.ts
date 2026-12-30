/** True cuando el navegador puede hacer ceremonias WebAuthn. */
export const passkeysSupported = () =>
  typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function'

/**
 * Mensaje para un error de passkey, o '' cuando la persona solo cerró el aviso del
 * navegador (no hay nada que reportar). Códigos de la API de passkeys de Supabase Auth.
 */
export function passkeyErrorMessage(error: unknown): string {
  const code = typeof error === 'object' && error && 'code' in error ? String((error as { code?: unknown }).code ?? '') : ''
  const name = typeof error === 'object' && error && 'name' in error ? String((error as { name?: unknown }).name ?? '') : ''
  const message = error instanceof Error ? error.message : String(error ?? '')

  if (name === 'NotAllowedError' || name === 'AbortError' || /not allowed|cancel|abort|timed out/i.test(message)) return ''
  // El navegador solo permite la passkey en example.com y sus subdominios (RP ID de
  // Supabase); en una dirección local o de vista previa sale "The RP ID ... is invalid for this domain".
  if (name === 'SecurityError' || /RP ID .*invalid/i.test(message)) {
    return 'Las passkeys solo funcionan en el dominio configurado en Supabase. Abre Tik ahí para usarla.'
  }
  switch (code) {
    case 'passkey_disabled': return 'Las passkeys todavía no están activadas. Pídelo al administrador.'
    case 'webauthn_credential_exists': return 'Este dispositivo ya tiene una passkey para tu cuenta.'
    case 'webauthn_credential_not_found': return 'Esta passkey no está registrada. Entra con tu contraseña y agrégala de nuevo.'
    case 'webauthn_challenge_expired':
    case 'webauthn_challenge_not_found': return 'La solicitud venció. Inténtalo de nuevo.'
    case 'too_many_passkeys': return 'Llegaste al máximo de passkeys. Quita una primero.'
    case 'email_not_confirmed': return 'Tu correo todavía no está confirmado.'
    case 'user_banned': return 'Esta cuenta está desactivada.'
    default: return message || 'No se pudo usar la passkey. Inténtalo de nuevo.'
  }
}
