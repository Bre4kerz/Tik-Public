import type { ReferenceData } from '../tickets/api'
import { ACTIVE_TICKET_STATUSES, type TicketListItem, type TicketPriority, type TicketStatus } from '../tickets/types'
import type { TicketAgeSettings } from '../settings/ticketAge'
import { computeAgentScore, finalizeAgentScore, type AgentScore } from './agentScore'
import { businessMinutesBetween, businessMinutesBetweenMs } from '../../shared/businessHours'

export type AnalyticsPeriod = 'today' | 'day' | 'week' | 'month'

export type AnalyticsMessage = {
  ticket_id: string
  direction: 'inbound' | 'outbound' | 'internal'
  delivery_status: string | null
  sender_user_id: string | null
  occurred_at: string
}

// Proyección liviana de support_ticket_events -- solo lo que hace falta para
// reconstruir cuánto tiempo pasó un ticket en cada estado (ver scheduledMinutesByTicket).
export type AnalyticsStatusEvent = {
  ticket_id: string
  created_at: string
  changes: Record<string, { from: unknown; to: unknown }>
  /** Quién hizo el cambio; null si fue automático (sincronización de correo, etc.). */
  actor_user_id?: string | null
}

/**
 * "Primera respuesta" en Indicadores es la primera atención de un miembro del equipo, lo
 * que ocurra antes: una respuesta enviada al cliente, una nota interna, o un
 * cambio a En progreso hecho por una persona. Los cambios automáticos no cuentan.
 */
export type TicketMetric = TicketListItem & {
  firstResponseAt: string | null
  firstResponseMinutes: number | null
  firstResponseUserId: string | null
  resolutionMinutes: number | null
  closeMinutes: number | null
  /** Para metas por prioridad: minutos hasta resolver sin contar Agendado ni Esperando cliente; null si sigue abierto. */
  slaResolutionMinutes: number | null
  /** Para metas por prioridad: minutos abierto hasta ahora sin contar Agendado ni Esperando cliente; null si ya terminó. */
  slaOpenMinutes: number | null
  /**
   * Se resolvió o cerró, volvió a un estado activo y el equipo tuvo que enviar otra
   * respuesta al cliente antes de volver a terminarlo. Una reapertura automática por un
   * "gracias" del cliente que se vuelve a resolver sin contestar no cuenta.
   */
  reopened: boolean
}

export type AnalyticsRow = {
  id: string
  name: string
  tickets: number
  completed: number
  completionRate: number
  averageResponseMinutes: number | null
  averageResolutionMinutes: number | null
}

/** Detalle de un agente para las tarjetas de Indicadores (sobre los tickets asignados creados en el periodo). */
export type AgentCard = AnalyticsRow & {
  active: number
  statuses: Record<TicketStatus, number>
  urgentOrHigh: number
  unanswered: number
  /** Puntaje compuesto 0-100 y su desglose (ver agentScore.ts). */
  score: AgentScore
  /** Respuestas enviadas por el agente (mensajes salientes) en el periodo, en cualquier ticket. */
  responsesSent: number
  /** Medianas: un ticket muy lento no arrastra el valor como en el promedio. */
  medianResponseMinutes: number | null
  medianResolutionMinutes: number | null
  /** Tickets suyos terminados en cada periodo de la tendencia. */
  completedTrend: number[]
}

/** Promedios del equipo con la misma base que las tarjetas, para comparar a cada agente. */
export type AgentTeamBaseline = {
  medianResponseMinutes: number | null
  medianResolutionMinutes: number | null
  score: AgentScore
}

export type TrendBucket = {
  key: string
  label: string
  created: number
  closed: number
  averageResponseMinutes: number | null
}

export type TicketAnalytics = {
  start: Date
  end: Date
  tickets: TicketMetric[]
  total: number
  active: number
  completed: number
  unanswered: number
  overdueUnanswered: number
  responseCoverage: number
  responseWithinTarget: number
  averageResponseMinutes: number | null
  averageResolutionMinutes: number | null
  averageCloseMinutes: number | null
  topClient: { name: string; tickets: number } | null
  priorities: Record<TicketPriority, number>
  statuses: Record<TicketStatus, number>
  agents: AnalyticsRow[]
  agentCards: AgentCard[]
  agentBaseline: AgentTeamBaseline
  clients: AnalyticsRow[]
  trend: TrendBucket[]
}

const COMPLETED_STATUSES: TicketStatus[] = ['resolved', 'closed']
// El promedio del equipo no se ajusta por volumen: es la referencia.
const FULL_TEAM_CONFIDENCE = Number.MAX_SAFE_INTEGER
const SENT_STATUSES = new Set(['manual_confirmed', 'accepted'])

function average(values: Array<number | null>): number | null {
  const present = values.filter((value): value is number => value !== null)
  return present.length ? present.reduce((sum, value) => sum + value, 0) / present.length : null
}

function median(values: Array<number | null>): number | null {
  const present = values.filter((value): value is number => value !== null).sort((a, b) => a - b)
  if (!present.length) return null
  const middle = Math.floor(present.length / 2)
  return present.length % 2 ? present[middle] : (present[middle - 1] + present[middle]) / 2
}

// Todos los tiempos de Indicadores son minutos hábiles (lun-vie 8:30-17:30, ver businessHours.ts).
function minutesBetween(start: string, end: string | null): number | null {
  return businessMinutesBetween(start, end)
}

// Cuánto tiempo pasó un ticket en estado 'scheduled' (agendado a una fecha
// futura, p. ej. un apagado de servidores programado) entre su creación y
// `endAt` (resuelto/cerrado, o ahora si sigue abierto). Reconstruye la línea
// de tiempo a partir de support_ticket_events (ya se guarda un evento por
// cada cambio de estado, incluyendo el de creación) -- no requiere ninguna
// tabla nueva. Se resta de resolutionMinutes/closeMinutes para que un ticket
// agendado varios días no infle el promedio de tiempo de resolución del
// equipo solo por haber esperado a propósito una fecha programada.
function scheduledMinutes(ticketEvents: AnalyticsStatusEvent[], endAt: string | null, now: Date, paused: TicketStatus[] = ['scheduled']): number {
  const statusEvents = ticketEvents
    .filter(event => event.changes.status)
    .map(event => ({ at: new Date(event.created_at).getTime(), to: event.changes.status.to as TicketStatus | null }))
    .sort((a, b) => a.at - b.at)
  if (!statusEvents.length) return 0

  const end = endAt ? new Date(endAt).getTime() : now.getTime()
  let totalMinutes = 0
  statusEvents.forEach((event, index) => {
    const segmentStart = event.at
    const segmentEnd = statusEvents[index + 1]?.at ?? end
    if (event.to && paused.includes(event.to) && segmentEnd > segmentStart) {
      totalMinutes += businessMinutesBetweenMs(segmentStart, segmentEnd)
    }
  })
  return totalMinutes
}

/**
 * True si alguna reapertura (de Resuelto/Cerrado a un estado activo) requirió que el
 * equipo enviara otra respuesta antes de volver a terminar el ticket (o hasta ahora,
 * si sigue abierto).
 */
function reopenedWithFollowUp(ticketEvents: AnalyticsStatusEvent[], sentTimes: number[], now: Date): boolean {
  const statusEvents = ticketEvents
    .filter(event => event.changes.status)
    .map(event => ({ at: new Date(event.created_at).getTime(), from: event.changes.status.from as TicketStatus | null, to: event.changes.status.to as TicketStatus | null }))
    .sort((a, b) => a.at - b.at)
  return statusEvents.some((event, index) => {
    const isReopen = event.from !== null && COMPLETED_STATUSES.includes(event.from) && !(event.to !== null && COMPLETED_STATUSES.includes(event.to))
    if (!isReopen) return false
    const finished = statusEvents.slice(index + 1).find(next => next.to !== null && COMPLETED_STATUSES.includes(next.to))
    const until = finished?.at ?? now.getTime()
    return sentTimes.some(sentAt => sentAt > event.at && sentAt <= until)
  })
}

function startOf(date: Date, period: AnalyticsPeriod): Date {
  const result = new Date(date)
  // "Hoy" se agrupa por hora.
  if (period === 'today') {
    result.setMinutes(0, 0, 0)
    return result
  }
  result.setHours(0, 0, 0, 0)
  if (period === 'week') {
    const day = result.getDay() || 7
    result.setDate(result.getDate() - day + 1)
  }
  if (period === 'month') result.setDate(1)
  return result
}

function addPeriod(date: Date, period: AnalyticsPeriod, amount: number): Date {
  const result = new Date(date)
  if (period === 'today') result.setHours(result.getHours() + amount)
  if (period === 'day') result.setDate(result.getDate() + amount)
  if (period === 'week') result.setDate(result.getDate() + amount * 7)
  if (period === 'month') result.setMonth(result.getMonth() + amount)
  return result
}

function periodCount(period: AnalyticsPeriod, now: Date): number {
  // Hoy: una barra por hora desde las 00:00 hasta la hora actual.
  if (period === 'today') return now.getHours() + 1
  return period === 'day' ? 14 : 12
}

export function analyticsStart(period: AnalyticsPeriod, now = new Date()): Date {
  if (period === 'today') {
    const midnight = new Date(now)
    midnight.setHours(0, 0, 0, 0)
    return midnight
  }
  return addPeriod(startOf(now, period), period, -(periodCount(period, now) - 1))
}

function bucketKey(date: Date, period: AnalyticsPeriod): string {
  return startOf(date, period).toISOString()
}

function bucketLabel(date: Date, period: AnalyticsPeriod): string {
  if (period === 'today') return `${String(date.getHours()).padStart(2, '0')} h`
  if (period === 'month') return new Intl.DateTimeFormat('es-MX', { month: 'short', year: '2-digit' }).format(date)
  if (period === 'week') return `Sem. ${new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short' }).format(date)}`
  return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short' }).format(date)
}

function buildRows(
  tickets: TicketMetric[],
  entities: Array<{ id: string; name: string }>,
  entityId: (ticket: TicketMetric) => string | null,
  responseEntityId?: (ticket: TicketMetric) => string | null,
): AnalyticsRow[] {
  return entities.map(entity => {
    const owned = tickets.filter(ticket => entityId(ticket) === entity.id)
    const responded = responseEntityId ? tickets.filter(ticket => responseEntityId(ticket) === entity.id) : owned
    const completed = owned.filter(ticket => COMPLETED_STATUSES.includes(ticket.status)).length
    return {
      id: entity.id,
      name: entity.name,
      tickets: owned.length,
      completed,
      completionRate: owned.length ? completed / owned.length * 100 : 0,
      averageResponseMinutes: average(responded.map(ticket => ticket.firstResponseMinutes)),
      averageResolutionMinutes: average(owned.map(ticket => ticket.resolutionMinutes)),
    }
  }).filter(row => row.tickets > 0 || row.averageResponseMinutes !== null)
    .sort((a, b) => b.tickets - a.tickets || a.name.localeCompare(b.name))
}

export function buildTicketAnalytics(
  sourceTickets: TicketListItem[],
  messages: AnalyticsMessage[],
  events: AnalyticsStatusEvent[],
  references: ReferenceData,
  period: AnalyticsPeriod,
  ageSettings: TicketAgeSettings,
  now = new Date(),
): TicketAnalytics {
  const start = analyticsStart(period, now)
  const end = now
  // Primera atención: respuesta enviada, nota interna de un miembro o cambio a En progreso
  // hecho por una persona (no la sincronización), lo que ocurra antes. Cerrar o resolver
  // no cuenta: un supervisor que cierra en lote no "atendió" el ticket.
  const firstResponses = new Map<string, { occurred_at: string; sender_user_id: string | null }>()
  const attentions = [
    ...messages
      .filter(message => (message.direction === 'outbound' && SENT_STATUSES.has(message.delivery_status ?? ''))
        || (message.direction === 'internal' && message.sender_user_id))
      .map(message => ({ ticket_id: message.ticket_id, occurred_at: message.occurred_at, sender_user_id: message.sender_user_id })),
    ...events
      .filter(event => event.actor_user_id && event.changes.status && event.changes.status.to === 'in_progress')
      .map(event => ({ ticket_id: event.ticket_id, occurred_at: event.created_at, sender_user_id: event.actor_user_id ?? null })),
  ]
  attentions
    .sort((a, b) => new Date(a.occurred_at).getTime() - new Date(b.occurred_at).getTime())
    .forEach(attention => { if (!firstResponses.has(attention.ticket_id)) firstResponses.set(attention.ticket_id, attention) })

  const sentByTicket = new Map<string, number[]>()
  messages
    .filter(message => message.direction === 'outbound' && SENT_STATUSES.has(message.delivery_status ?? ''))
    .forEach(message => sentByTicket.set(message.ticket_id, [...(sentByTicket.get(message.ticket_id) ?? []), new Date(message.occurred_at).getTime()]))

  const eventsByTicket = new Map<string, AnalyticsStatusEvent[]>()
  events.forEach(event => eventsByTicket.set(event.ticket_id, [...(eventsByTicket.get(event.ticket_id) ?? []), event]))

  const sourceMetrics = sourceTickets.map(ticket => {
      const firstResponse = firstResponses.get(ticket.id)
      const endAt = ticket.resolved_at ?? ticket.closed_at
      // Agendado y Esperando cliente no cuentan como tiempo de resolución/cierre: el reloj
      // se congela mientras el ticket espera una fecha o la respuesta del cliente.
      const scheduledMinutesForTicket = scheduledMinutes(eventsByTicket.get(ticket.id) ?? [], endAt, now, ['scheduled', 'waiting_customer'])
      const rawResolutionMinutes = minutesBetween(ticket.created_at, endAt)
      const rawCloseMinutes = minutesBetween(ticket.created_at, ticket.closed_at)
      const ticketEvents = eventsByTicket.get(ticket.id) ?? []
      const completed = COMPLETED_STATUSES.includes(ticket.status)
      const pausedMinutes = scheduledMinutes(ticketEvents, completed ? endAt : null, now, ['scheduled', 'waiting_customer'])
      const rawOpenMinutes = minutesBetween(ticket.created_at, now.toISOString())
      return {
        ...ticket,
        firstResponseAt: firstResponse?.occurred_at ?? null,
        firstResponseMinutes: minutesBetween(ticket.created_at, firstResponse?.occurred_at ?? null),
        firstResponseUserId: firstResponse?.sender_user_id ?? null,
        resolutionMinutes: rawResolutionMinutes === null ? null : Math.max(0, rawResolutionMinutes - scheduledMinutesForTicket),
        closeMinutes: rawCloseMinutes === null ? null : Math.max(0, rawCloseMinutes - scheduledMinutesForTicket),
        slaResolutionMinutes: completed && rawResolutionMinutes !== null ? Math.max(0, rawResolutionMinutes - pausedMinutes) : null,
        slaOpenMinutes: completed || rawOpenMinutes === null ? null : Math.max(0, rawOpenMinutes - pausedMinutes),
        reopened: reopenedWithFollowUp(ticketEvents, sentByTicket.get(ticket.id) ?? [], now),
      }
    })
  const tickets = sourceMetrics.filter(ticket => new Date(ticket.created_at) >= start && new Date(ticket.created_at) <= end)
  const resolvedDuringPeriod = sourceMetrics.filter(ticket => {
    const value = ticket.resolved_at ?? ticket.closed_at
    return value && new Date(value) >= start && new Date(value) <= end
  })
  const closedDuringPeriod = sourceMetrics.filter(ticket => ticket.closed_at && new Date(ticket.closed_at) >= start && new Date(ticket.closed_at) <= end)

  const answered = tickets.filter(ticket => ticket.firstResponseMinutes !== null)
  const activeTickets = tickets.filter(ticket => ACTIVE_TICKET_STATUSES.includes(ticket.status))
  const unansweredTickets = activeTickets.filter(ticket => ticket.firstResponseMinutes === null)
  const priorities = { low: 0, normal: 0, high: 0, urgent: 0 } satisfies Record<TicketPriority, number>
  const statuses = { open: 0, in_progress: 0, waiting_customer: 0, scheduled: 0, resolved: 0, closed: 0 } satisfies Record<TicketStatus, number>
  tickets.forEach(ticket => { priorities[ticket.priority]++; statuses[ticket.status]++ })

  const clientCounts = new Map<string, number>()
  tickets.forEach(ticket => {
    const name = ticket.client?.name ?? 'Cliente no disponible'
    clientCounts.set(name, (clientCounts.get(name) ?? 0) + 1)
  })
  const topClientEntry = [...clientCounts.entries()].sort((a, b) => b[1] - a[1])[0]

  const count = periodCount(period, now)
  const trend = Array.from({ length: count }, (_, index) => {
    const date = addPeriod(start, period, index)
    const key = bucketKey(date, period)
    const bucketTickets = tickets.filter(ticket => bucketKey(new Date(ticket.created_at), period) === key)
    const closed = sourceMetrics.filter(ticket => ticket.closed_at && new Date(ticket.closed_at) >= start && new Date(ticket.closed_at) <= end && bucketKey(new Date(ticket.closed_at), period) === key).length
    return { key, label: bucketLabel(date, period), created: bucketTickets.length, closed, averageResponseMinutes: average(bucketTickets.map(ticket => ticket.firstResponseMinutes)) }
  })

  const agents = buildRows(
    tickets,
    references.members.map(member => ({ id: member.user_id, name: member.display_name || member.email })),
    ticket => ticket.assignee_user_id,
    ticket => ticket.firstResponseUserId,
  )
  const completedAt = (ticket: TicketMetric) => ticket.resolved_at ?? ticket.closed_at
  const sentInPeriod = messages.filter(message =>
    message.direction === 'outbound' && SENT_STATUSES.has(message.delivery_status ?? '') && message.sender_user_id
    && new Date(message.occurred_at) >= start && new Date(message.occurred_at) <= end)
  const agentCards: AgentCard[] = agents.map(agent => {
    const owned = tickets.filter(ticket => ticket.assignee_user_id === agent.id)
    const statuses = { open: 0, in_progress: 0, waiting_customer: 0, scheduled: 0, resolved: 0, closed: 0 } satisfies Record<TicketStatus, number>
    owned.forEach(ticket => { statuses[ticket.status]++ })
    const active = owned.filter(ticket => ACTIVE_TICKET_STATUSES.includes(ticket.status))
    const respondedByAgent = tickets.filter(ticket => ticket.firstResponseUserId === agent.id)
    const completedTrend = trend.map(bucket => sourceMetrics.filter(ticket => {
      const value = completedAt(ticket)
      return ticket.assignee_user_id === agent.id && COMPLETED_STATUSES.includes(ticket.status) && value
        && new Date(value) >= start && new Date(value) <= end && bucketKey(new Date(value), period) === bucket.key
    }).length)
    return {
      ...agent,
      active: active.length,
      statuses,
      urgentOrHigh: owned.filter(ticket => ticket.priority === 'urgent' || ticket.priority === 'high').length,
      unanswered: active.filter(ticket => ticket.firstResponseMinutes === null).length,
      score: computeAgentScore(owned, respondedByAgent, now),
      responsesSent: sentInPeriod.filter(message => message.sender_user_id === agent.id).length,
      medianResponseMinutes: median(respondedByAgent.map(ticket => ticket.firstResponseMinutes)),
      medianResolutionMinutes: median(owned.map(ticket => ticket.resolutionMinutes)),
      completedTrend,
    }
  })
  const assigned = tickets.filter(ticket => ticket.assignee_user_id)
  const teamBase = computeAgentScore(assigned, tickets.filter(ticket => ticket.firstResponseUserId), now)
  // Carga: puntos de prioridad contra el agente con más carga (100). El equipo usa el promedio.
  const maxLoad = Math.max(0, ...agentCards.map(card => card.score.load.points))
  const loadRate = (points: number) => maxLoad ? points / maxLoad * 100 : null
  agentCards.forEach(card => {
    card.score = finalizeAgentScore(card.score, card.tickets, loadRate(card.score.load.points), teamBase.performance)
  })
  const loadedCards = agentCards.filter(card => card.tickets > 0)
  const teamLoadRate = loadedCards.length && maxLoad
    ? loadedCards.reduce((sum, card) => sum + (card.score.load.rate ?? 0), 0) / loadedCards.length
    : null
  const agentBaseline: AgentTeamBaseline = {
    medianResponseMinutes: median(tickets.filter(ticket => ticket.firstResponseUserId).map(ticket => ticket.firstResponseMinutes)),
    medianResolutionMinutes: median(assigned.map(ticket => ticket.resolutionMinutes)),
    score: finalizeAgentScore(teamBase, FULL_TEAM_CONFIDENCE, teamLoadRate, teamBase.performance),
  }

  const clients = buildRows(
    tickets,
    references.clients.map(client => ({ id: client.id, name: client.name })),
    ticket => ticket.client_id,
  )

  return {
    start,
    end,
    tickets,
    total: tickets.length,
    active: activeTickets.length,
    completed: tickets.filter(ticket => COMPLETED_STATUSES.includes(ticket.status)).length,
    unanswered: unansweredTickets.length,
    overdueUnanswered: unansweredTickets.filter(ticket => (minutesBetween(ticket.created_at, now.toISOString()) ?? 0) >= ageSettings.warning_from_minutes).length,
    responseCoverage: tickets.length ? answered.length / tickets.length * 100 : 0,
    responseWithinTarget: answered.length ? answered.filter(ticket => (ticket.firstResponseMinutes ?? Infinity) <= ageSettings.warning_from_minutes).length / answered.length * 100 : 0,
    averageResponseMinutes: average(tickets.map(ticket => ticket.firstResponseMinutes)),
    averageResolutionMinutes: average(resolvedDuringPeriod.map(ticket => ticket.resolutionMinutes)),
    averageCloseMinutes: average(closedDuringPeriod.map(ticket => ticket.closeMinutes)),
    topClient: topClientEntry ? { name: topClientEntry[0], tickets: topClientEntry[1] } : null,
    priorities,
    statuses,
    agents,
    agentCards,
    agentBaseline,
    clients,
    trend,
  }
}
