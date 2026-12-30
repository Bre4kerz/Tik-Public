import { isTicketAgePaused, ticketAgeLevel, type TicketAgeLevel, type TicketAgeSettings } from '../settings/ticketAge'
import { ACTIVE_TICKET_STATUSES, type TicketListItem, type TicketPriority } from './types'

// Modo pantalla (WallboardPage): qué tickets se muestran y en qué orden. Es la
// respuesta a "¿qué atiendo ahora?" vista de lejos, así que:
//   0. Los que esperan al cliente (en pausa) van al final: no dependen del equipo.
//   1. Urgentes primero, siempre.
//   2. Luego por semáforo de antigüedad (crítico > riesgo > atención > normal
//      > recién llegado) -- los mismos umbrales/colores de Configuración.
//   3. Luego por prioridad (alta > normal > baja).
//   4. Empate: el que lleva más tiempo en su estado actual.
// Se muestran los activos más los "Agendado" cuya fecha ya pasó: esos dejaron
// de estar en espera legítima y necesitan que alguien los mueva.

const LEVEL_RANK: Record<TicketAgeLevel | 'none', number> = { critical: 4, danger: 3, warning: 2, none: 1, fresh: 0 }
const PRIORITY_RANK: Record<TicketPriority, number> = { urgent: 3, high: 2, normal: 1, low: 0 }

export type WallboardRow = {
  ticket: TicketListItem
  level: TicketAgeLevel | null
  scheduledOverdue: boolean
}

export function isScheduledOverdue(ticket: TicketListItem, now: number): boolean {
  return ticket.status === 'scheduled' && Boolean(ticket.scheduled_for) && new Date(ticket.scheduled_for!).getTime() < now
}

export function wallboardRows(tickets: TicketListItem[], settings: TicketAgeSettings, now: number): WallboardRow[] {
  const rows = tickets
    .filter(ticket => ACTIVE_TICKET_STATUSES.includes(ticket.status) || isScheduledOverdue(ticket, now))
    .map(ticket => ({
      ticket,
      level: ticketAgeLevel(ticket.status_changed_at, ticket.status, settings, now),
      scheduledOverdue: isScheduledOverdue(ticket, now),
    }))

  // Un agendado vencido no tiene semáforo (no es "activo"); se ordena como riesgo.
  const levelRank = (row: WallboardRow) => (row.scheduledOverdue ? LEVEL_RANK.danger : LEVEL_RANK[row.level ?? 'none'])

  const paused = (row: WallboardRow) => Number(isTicketAgePaused(row.ticket.status))

  return rows.sort((a, b) =>
    paused(a) - paused(b)
    || Number(b.ticket.priority === 'urgent') - Number(a.ticket.priority === 'urgent')
    || levelRank(b) - levelRank(a)
    || PRIORITY_RANK[b.ticket.priority] - PRIORITY_RANK[a.ticket.priority]
    || new Date(a.ticket.status_changed_at).getTime() - new Date(b.ticket.status_changed_at).getTime(),
  )
}
