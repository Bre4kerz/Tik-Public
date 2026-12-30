// Qué correos entran en una corrida y en qué orden. Funciones puras, sin Deno,
// para poder probarlas con vitest.

type BatchMessage = { internetMessageId?: string; receivedDateTime: string }

const HOUR_MS = 60 * 60 * 1000
const MARGIN_MS = HOUR_MS
const MAX_CATCH_UP_MS = 7 * 24 * HOUR_MS

/** Desde cuándo hay que leer para no saltarse nada; null si el buzón nunca se ha sincronizado. */
export function catchUpSince(lastSyncedAt: string | null, now: number): string | null {
  if (!lastSyncedAt) return null
  return new Date(Math.max(new Date(lastSyncedAt).getTime() - MARGIN_MS, now - MAX_CATCH_UP_MS)).toISOString()
}

/**
 * Del más viejo al más nuevo, para que un hilo se registre en orden. El mismo
 * correo en dos carpetas (mismo internetMessageId) queda una sola vez, y gana
 * la copia de la Bandeja de entrada: es la única que puede crear tickets.
 */
export function buildBatch<T extends BatchMessage>(inbox: T[], other: T[]): Array<{ message: T; fromInbox: boolean }> {
  const seen = new Set<string>()
  return [
    ...inbox.map(message => ({ message, fromInbox: true })),
    ...other.map(message => ({ message, fromInbox: false })),
  ]
    .filter(({ message }) => {
      if (!message.internetMessageId) return true
      if (seen.has(message.internetMessageId)) return false
      seen.add(message.internetMessageId)
      return true
    })
    .sort((a, b) => Date.parse(a.message.receivedDateTime) - Date.parse(b.message.receivedDateTime))
}

/** Postgres rechazó el contenido (SQLSTATE 22 y 23), no fue una falla pasajera. */
export function isDataError(error: { code?: string }): boolean {
  return /^2[23]/.test(error.code ?? '')
}
