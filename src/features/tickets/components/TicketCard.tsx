import type { CSSProperties } from 'react'
import { ArrowUpRight, Building2, CalendarClock, Clock3, PauseCircle, UserRound, UserRoundPlus } from 'lucide-react'
import { Link } from 'react-router-dom'
import { ACTIVE_TICKET_STATUSES, ticketFolio, type TicketListItem } from '../types'
import { PriorityBadge, relativeDate, StatusBadge } from '../../../shared/ui'
import { formatTicketAge, isTicketAgePaused, ticketAgeColor, ticketAgeLevel, ticketAgeMinutes, type TicketAgeSettings } from '../../settings/ticketAge'
import { clientLogoUrl } from '../../../shared/clientLogo'

/**
 * Tarjeta de un ticket con semáforo por antigüedad (la de la cola y la de
 * Mis tickets). Con `onToggle` lleva casilla de selección para el cierre masivo.
 * Con `showAssignedBy` (Mis tickets, donde el responsable siempre es el mismo)
 * el pie dice quién lo asignó en lugar del responsable.
 */
export function TicketCard({
  ticket, now, ageSettings, selected = false, onToggle, showAssignedBy = false,
}: {
  ticket: TicketListItem
  now: number
  ageSettings: TicketAgeSettings
  selected?: boolean
  onToggle?: () => void
  showAssignedBy?: boolean
}) {
  const isActive = ACTIVE_TICKET_STATUSES.includes(ticket.status)
  const clientLogo = clientLogoUrl(ticket.client?.logo_path)
  const ageMinutes = ticketAgeMinutes(ticket.status_changed_at, now)
  const ageLevel = ticketAgeLevel(ticket.status_changed_at, ticket.status, ageSettings, now)
  const ageStyle = ageLevel ? { '--age-color': ticketAgeColor(ageLevel, ageSettings) } as CSSProperties : undefined
  const isScheduledOverdue = ticket.status === 'scheduled' && Boolean(ticket.scheduled_for) && new Date(ticket.scheduled_for!).getTime() < now
  const assigneeName = ticket.assignee?.display_name || ticket.assignee?.email
  const assignedByName = ticket.assigned_by_user_id ? ticket.assignedBy?.display_name || ticket.assignedBy?.email || 'un usuario' : 'asignación automática'
  const selectable = Boolean(onToggle)

  return (
    // La casilla va como hermana del Link: un enlace no puede contener otro control.
    <div className={`relative min-w-0 rounded-panel ${selected ? 'ring-2 ring-accent/60' : ''}`}>
      {selectable && (
        <input
          type="checkbox"
          className="absolute left-4 top-[18px] z-[1] h-4 w-4 cursor-pointer"
          checked={selected}
          onChange={onToggle}
          aria-label={`Seleccionar ${ticketFolio(ticket.ticket_number)}`}
        />
      )}
      <Link
        to={`/tickets/${ticket.id}`}
        style={ageStyle}
        aria-label={`Abrir ${ticketFolio(ticket.ticket_number)}: ${ticket.subject}`}
        className={`ticket-widget group flex h-full min-h-[196px] min-w-0 flex-col rounded-panel border border-line bg-bg/35 p-4 text-fg no-underline transition-[border-color,box-shadow] duration-200 hover:border-accent/40 ${ageLevel ? `ticket-age-${ageLevel}` : ''}`}
      >
        <div className={`flex items-center justify-between gap-2 ${selectable ? 'pl-6' : ''}`}>
          <span className="folio">{ticketFolio(ticket.ticket_number)}</span>
          <div className="flex flex-wrap items-center justify-end gap-2.5">
            {isActive && (isTicketAgePaused(ticket.status)
              ? <span className="pill text-muted" title={`Esperando respuesta del cliente desde hace ${formatTicketAge(ageMinutes)} hábiles. El tiempo no cuenta hasta que conteste.`}><PauseCircle size={12} aria-hidden="true" />En pausa</span>
              : <span className={`pill ${ageLevel ? 'age-tint' : 'text-muted'}`}><Clock3 size={12} aria-hidden="true" />{formatTicketAge(ageMinutes)}</span>)}
            {ticket.status === 'scheduled' && ticket.scheduled_for && (
              <span className={`pill ${isScheduledOverdue ? 'text-danger' : 'text-muted'}`}>
                <CalendarClock size={12} aria-hidden="true" />
                {isScheduledOverdue ? 'Vencido' : new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short' }).format(new Date(ticket.scheduled_for))}
              </span>
            )}
            <StatusBadge status={ticket.status} />
          </div>
        </div>
        <h2 className="mb-3 mt-3 line-clamp-2 min-h-[2.6em] text-[14px] font-semibold leading-snug text-fg" title={ticket.subject}>{ticket.subject}</h2>
        <div className="mb-3 flex min-w-0 items-center gap-2.5">
          {clientLogo
            ? <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white p-1 ring-1 ring-inset ring-black/5" aria-hidden="true">
              <img src={clientLogo} alt="" loading="lazy" className="h-full w-full object-contain" draggable={false} />
            </span>
            : <Building2 size={15} className="shrink-0 text-accent" aria-hidden="true" />}
          <div className="min-w-0">
            <p className="truncate text-[13px] text-fg/90">{ticket.client?.name ?? 'Cliente no disponible'}</p>
            <p className="truncate text-xs text-muted">{ticket.requester?.name || ticket.requester?.email || 'Sin contacto'}</p>
          </div>
        </div>
        <div className="mt-auto flex items-center gap-2 border-t border-line pt-3 text-xs">
          <PriorityBadge priority={ticket.priority} />
          {showAssignedBy
            ? <span className="flex min-w-0 flex-1 items-center gap-1 truncate text-muted" title={`Asignado por ${assignedByName}`}>
              <UserRoundPlus size={13} className="shrink-0 text-orange" aria-hidden="true" /><span className="truncate">Asignó <span className="font-medium text-fg">{assignedByName}</span></span>
            </span>
            : <span className={`flex min-w-0 flex-1 items-center gap-1 truncate ${assigneeName ? 'font-medium text-orange' : 'text-muted'}`} title={assigneeName || 'Sin asignar'}>
              <UserRound size={13} className="shrink-0" aria-hidden="true" /><span className="truncate">{assigneeName || 'Sin asignar'}</span>
            </span>}
          <span className="flex shrink-0 items-center gap-1 text-muted" title={new Date(ticket.last_activity_at).toLocaleString('es-MX')}>
            <Clock3 size={13} aria-hidden="true" />{relativeDate(ticket.last_activity_at)}
          </span>
          <ArrowUpRight size={16} className="shrink-0 text-accent opacity-60 transition-[transform,opacity] group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:opacity-100" aria-hidden="true" />
        </div>
      </Link>
    </div>
  )
}
