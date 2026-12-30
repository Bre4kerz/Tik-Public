import type { TicketPriority, TicketStatus } from '../../features/tickets/types'

// Las variables --status-*-fg usan nombres cortos (ver src/index.css).
const STATUS_VAR_KEY: Record<TicketStatus, string> = {
  open: 'open', in_progress: 'progress', waiting_customer: 'waiting', scheduled: 'scheduled', resolved: 'resolved', closed: 'closed',
}

/** Color CSS de un estado, p. ej. para puntos de línea de tiempo, franjas o el trazo del modo pantalla. */
export function statusColor(status: TicketStatus): string {
  return `var(--status-${STATUS_VAR_KEY[status]}-fg)`
}

export function priorityColor(priority: TicketPriority): string {
  return `var(--priority-${priority}-fg)`
}
