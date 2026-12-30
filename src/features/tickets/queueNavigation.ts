// La cola guarda aquí su lista visible (ya filtrada y en su orden) para que el
// detalle del ticket pueda ir al anterior/siguiente sin volver a la cola, y
// para que "Volver a tickets" regrese con los mismos filtros.
//
// sessionStorage y no estado de React Router: sobrevive a un refresh del
// detalle, y es por pestaña -- dos pestañas con filtros distintos no se pisan.

const STORAGE_KEY = 'tik.queueNavigation'

export type QueueNavigationEntry = { id: string; ticketNumber: number; subject: string }

export type QueueNavigation = {
  entries: QueueNavigationEntry[]
  // Query string de la cola (filtros), sin el "?" inicial.
  search: string
}

export function saveQueueNavigation(navigation: QueueNavigation): void {
  try { window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(navigation)) } catch { /* almacenamiento no disponible */ }
}

export function readQueueNavigation(): QueueNavigation | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<QueueNavigation>
    if (!Array.isArray(parsed.entries)) return null
    return { entries: parsed.entries, search: typeof parsed.search === 'string' ? parsed.search : '' }
  } catch {
    return null
  }
}

export type TicketNeighbors = {
  position: number // 1-based
  total: number
  previous: QueueNavigationEntry | null
  next: QueueNavigationEntry | null
}

// null si el ticket no está en la lista guardada (p. ej. se abrió desde un link
// directo): en ese caso no hay "anterior/siguiente" que tenga sentido mostrar.
export function findNeighbors(navigation: QueueNavigation | null, ticketId: string): TicketNeighbors | null {
  if (!navigation) return null
  const index = navigation.entries.findIndex(entry => entry.id === ticketId)
  if (index === -1) return null
  return {
    position: index + 1,
    total: navigation.entries.length,
    previous: navigation.entries[index - 1] ?? null,
    next: navigation.entries[index + 1] ?? null,
  }
}
