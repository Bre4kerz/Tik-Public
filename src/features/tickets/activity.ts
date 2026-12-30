import { ticketFolio, type ActivityItem } from './types'

// Banner de actividad (cola y modo pantalla): de las filas de
// support_recent_activity() a frases como "Ana cerró TIK-000074 de Cliente X".

/** Uno o varios eventos seguidos del mismo tipo y la misma persona. */
export type ActivityEntry = {
  key: string
  kind: ActivityItem['kind']
  actor: string | null
  items: ActivityItem[]
  created_at: string
}

export type ActivitySegment = { text: string; strong?: boolean }

// Un cierre masivo de 40 tickets serían 40 frases iguales: los eventos del
// mismo tipo y la misma persona dentro de esta ventana se juntan en una.
const GROUP_WINDOW_MS = 2 * 60_000

/** Agrupa las filas (más recientes primero) en entradas del banner. */
export function groupActivity(items: ActivityItem[]): ActivityEntry[] {
  const entries: ActivityEntry[] = []
  for (const item of items) {
    const last = entries.at(-1)
    const oldest = last?.items.at(-1)
    if (last && oldest && last.kind === item.kind && last.actor === item.actor_name
      && new Date(oldest.created_at).getTime() - new Date(item.created_at).getTime() <= GROUP_WINDOW_MS) {
      last.items.push(item)
      continue
    }
    entries.push({ key: String(item.id), kind: item.kind, actor: item.actor_name, items: [item], created_at: item.created_at })
  }
  return entries
}

const VERBS: Record<ActivityItem['kind'], { actor: string; anonymous: string; anonymousPlural: string }> = {
  closed: { actor: 'cerró', anonymous: 'Se cerró', anonymousPlural: 'Se cerraron' },
  resolved: { actor: 'resolvió', anonymous: 'Se resolvió', anonymousPlural: 'Se resolvieron' },
  created: { actor: 'registró', anonymous: 'Nuevo ticket', anonymousPlural: 'Llegaron' },
}

/** La frase de una entrada, en partes para poder resaltar nombre y folio. */
export function activitySentence(entry: ActivityEntry): ActivitySegment[] {
  const verb = VERBS[entry.kind]
  const head: ActivitySegment[] = entry.actor
    ? [{ text: entry.actor, strong: true }, { text: ` ${verb.actor} ` }]
    : [{ text: `${verb.anonymous} ` }]

  if (entry.items.length > 1) {
    const target = { text: `${entry.items.length} tickets${!entry.actor && entry.kind === 'created' ? ' nuevos' : ''}`, strong: true }
    return entry.actor ? [...head, target] : [{ text: `${verb.anonymousPlural} ` }, target]
  }

  const [item] = entry.items
  const client = item.client_name ? [{ text: ' de ' }, { text: item.client_name, strong: true }] : []
  return [...head, { text: ticketFolio(item.ticket_number), strong: true }, ...client]
}

/** Extracto de la solución: solo cuando la entrada es un ticket con nota. */
export function activityNote(entry: ActivityEntry, max = 140): string | null {
  if (entry.items.length !== 1) return null
  const note = entry.items[0].resolution_note?.replace(/\s+/g, ' ').trim()
  if (!note) return null
  return note.length > max ? `${note.slice(0, max - 1).trimEnd()}…` : note
}
