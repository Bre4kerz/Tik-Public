import { CalendarClock, CheckCircle2, ChevronsUp, CircleDot, CircleSlash, Flame, Hourglass, Minus, PlayCircle, SignalMedium, type LucideIcon } from 'lucide-react'
import { PRIORITY_LABELS, STATUS_LABELS, type TicketPriority, type TicketStatus } from '../../features/tickets/types'

const STATUS_ICONS: Record<TicketStatus, LucideIcon> = {
  open: CircleDot,
  in_progress: PlayCircle,
  waiting_customer: Hourglass,
  scheduled: CalendarClock,
  resolved: CheckCircle2,
  closed: CircleSlash,
}

const PRIORITY_ICONS: Record<TicketPriority, LucideIcon> = {
  low: Minus,
  normal: SignalMedium,
  high: ChevronsUp,
  urgent: Flame,
}

/** Estado del ticket: siempre icono + texto, nunca solo color (regla de StatusPill en DS). */
export function StatusBadge({ status }: { status: TicketStatus }) {
  const Icon = STATUS_ICONS[status]
  return <span className={`pill status-${status}`}><Icon size={12} aria-hidden="true" />{STATUS_LABELS[status]}</span>
}

export function PriorityBadge({ priority }: { priority: TicketPriority }) {
  const Icon = PRIORITY_ICONS[priority]
  return <span className={`pill priority-${priority}`}><Icon size={12} aria-hidden="true" />{PRIORITY_LABELS[priority]}</span>
}
