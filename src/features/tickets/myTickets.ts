import type { TicketAgeSettings } from '../settings/ticketAge'
import { isDoneStatus, type TicketListItem } from './types'
import { isScheduledOverdue, wallboardRows } from './wallboard'

// Mis tickets: lo que una persona tiene asignado y sigue en curso (todo lo que
// no está resuelto ni cerrado, agendados incluidos). Orden: primero lo mismo y
// en el mismo orden que el modo pantalla ("¿qué atiendo ahora?"), y al final
// los agendados que aún no llegan a su fecha, del más próximo al más lejano.

export function myTickets(tickets: TicketListItem[], userId: string, settings: TicketAgeSettings, now: number): TicketListItem[] {
  const mine = tickets.filter(ticket => ticket.assignee_user_id === userId && !isDoneStatus(ticket.status))
  const urgentFirst = wallboardRows(mine, settings, now).map(row => row.ticket)
  const upcoming = mine
    .filter(ticket => ticket.status === 'scheduled' && !isScheduledOverdue(ticket, now))
    .sort((a, b) => scheduledTime(a) - scheduledTime(b))
  return [...urgentFirst, ...upcoming]
}

// Agendado sin fecha: al final.
function scheduledTime(ticket: TicketListItem): number {
  return ticket.scheduled_for ? new Date(ticket.scheduled_for).getTime() : Number.POSITIVE_INFINITY
}
