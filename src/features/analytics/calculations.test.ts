import { describe, expect, it } from 'vitest'
import { DEFAULT_TICKET_AGE_SETTINGS } from '../settings/ticketAge'
import type { ReferenceData } from '../tickets/api'
import type { TicketListItem } from '../tickets/types'
import { buildTicketAnalytics, type AnalyticsMessage, type AnalyticsStatusEvent } from './calculations'

// Lunes 17:00 hora local: todos los tiempos de estas pruebas caen dentro del horario de atención.
const now = new Date('2026-08-24T17:00:00')
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString()

const references = {
  clients: [{ id: 'client-1', name: 'Acme', created_at: ago(5000) }],
  contacts: [],
  members: [{ user_id: 'agent-1', email: 'agent@example.com', display_name: 'Ana', role: 'agent', area: 'servers', is_active: true, created_at: ago(5000), updated_at: ago(5000) }],
} satisfies ReferenceData

function ticket(overrides: Partial<TicketListItem>): TicketListItem {
  return {
    id: 'ticket-1', ticket_number: 1, client_id: 'client-1', requester_contact_id: 'contact-1', subject: 'Ayuda',
    status: 'closed', priority: 'normal', assignee_user_id: 'agent-1', created_by_user_id: 'agent-1', updated_by_user_id: 'agent-1',
    created_at: ago(120), updated_at: ago(1), last_activity_at: ago(1), status_changed_at: ago(1), resolved_at: ago(10), closed_at: ago(0),
    scheduled_for: null, area: 'servers', level: null, ai_recommendation: null, resolution_note: null, assigned_by_user_id: null, assigned_at: null,
    client: references.clients[0], requester: null, assignee: references.members[0], assignedBy: null, ...overrides,
  }
}

describe('ticket analytics', () => {
  it('calculates response, close, backlog, agent and client KPIs', () => {
    const tickets = [
      ticket({}),
      ticket({ id: 'ticket-2', ticket_number: 2, status: 'open', priority: 'urgent', created_at: ago(300), resolved_at: null, closed_at: null }),
    ]
    const messages: AnalyticsMessage[] = [
      { ticket_id: 'ticket-1', direction: 'outbound', delivery_status: 'manual_confirmed', sender_user_id: 'agent-1', occurred_at: ago(90) },
    ]
    const result = buildTicketAnalytics(tickets, messages, [], references, 'day', DEFAULT_TICKET_AGE_SETTINGS, now)

    expect(result.total).toBe(2)
    expect(result.averageResponseMinutes).toBe(30)
    expect(result.averageCloseMinutes).toBe(120)
    expect(result.responseCoverage).toBe(50)
    expect(result.responseWithinTarget).toBe(100)
    expect(result.unanswered).toBe(1)
    expect(result.overdueUnanswered).toBe(1)
    expect(result.topClient).toEqual({ name: 'Acme', tickets: 2 })
    expect(result.priorities).toMatchObject({ normal: 1, urgent: 1 })
    expect(result.agents[0]).toMatchObject({ name: 'Ana', tickets: 2, completed: 1, averageResponseMinutes: 30 })
    expect(result.clients[0]).toMatchObject({ name: 'Acme', tickets: 2, completed: 1 })
    expect(result.agentCards[0]).toMatchObject({
      name: 'Ana', active: 1, urgentOrHigh: 1, unanswered: 1, responsesSent: 1,
      statuses: { open: 1, closed: 1, in_progress: 0, waiting_customer: 0, scheduled: 0, resolved: 0 },
    })
    expect(result.agentCards[0].completedTrend.reduce((sum, value) => sum + value, 0)).toBe(1)
    expect(result.agentBaseline).toMatchObject({ medianResponseMinutes: 30 })
    // Cerrado normal (2 pts) vs urgente abierto (4 pts): 2/6 terminados.
    expect(result.agentCards[0].score.completion.rate).toBeCloseTo(100 / 3)
    // Respondido en 30 min (meta normal 4 h) + urgente sin respuesta tras 5 h (meta 15 min): 2/6.
    expect(result.agentCards[0].score.response).toMatchObject({ hits: 1, total: 2 })
    // Resuelto en 110 min (meta 24 h) + urgente abierto 5 h (meta 4 h): 2/6.
    expect(result.agentCards[0].score.resolution).toMatchObject({ hits: 1, total: 2 })
    expect(result.agentCards[0].score.quality).toMatchObject({ rate: 100, hits: 1, total: 1 })
    // Desempeño (30/20/20/10 sobre 80) + carga 20% (única agente = 100% de carga).
    const performance = ((100 / 3) * 0.30 + (100 / 3) * 0.20 + (100 / 3) * 0.20 + 100 * 0.10) / 0.80
    expect(result.agentCards[0].score.performance).toBeCloseTo(performance)
    expect(result.agentCards[0].score.load).toMatchObject({ rate: 100, points: 6 })
    expect(result.agentCards[0].score.score).toBeCloseTo(performance * 0.80 + 100 * 0.20)
  })

  it('does not count drafts as a first response', () => {
    const messages: AnalyticsMessage[] = [
      { ticket_id: 'ticket-1', direction: 'outbound', delivery_status: 'draft', sender_user_id: 'agent-1', occurred_at: ago(90) },
    ]
    const result = buildTicketAnalytics([ticket({ status: 'open', resolved_at: null, closed_at: null })], messages, [], references, 'day', DEFAULT_TICKET_AGE_SETTINGS, now)
    expect(result.averageResponseMinutes).toBeNull()
    expect(result.unanswered).toBe(1)
  })

  it('subtracts time spent scheduled from resolution and close KPIs', () => {
    // Cronología: creado hace 300 min -> agendado hace 250 -> retomado (in_progress) hace 100
    // -> resuelto hace 10 -> cerrado hace 5. Pasó 150 min agendado (250 -> 100) que no debe
    // contar como tiempo real de resolución/cierre.
    const scheduledTicket = ticket({
      id: 'ticket-scheduled', status: 'closed', created_at: ago(300), resolved_at: ago(10), closed_at: ago(5),
    })
    const events: AnalyticsStatusEvent[] = [
      { ticket_id: 'ticket-scheduled', created_at: ago(300), changes: { status: { from: null, to: 'open' } } },
      { ticket_id: 'ticket-scheduled', created_at: ago(250), changes: { status: { from: 'open', to: 'scheduled' } } },
      { ticket_id: 'ticket-scheduled', created_at: ago(100), changes: { status: { from: 'scheduled', to: 'in_progress' } } },
    ]
    const result = buildTicketAnalytics([scheduledTicket], [], events, references, 'day', DEFAULT_TICKET_AGE_SETTINGS, now)

    expect(result.tickets[0].resolutionMinutes).toBe(140) // 290 crudos - 150 agendado
    expect(result.tickets[0].closeMinutes).toBe(145) // 295 crudos - 150 agendado
  })

  it('does not count scheduled tickets as active/backlog', () => {
    const result = buildTicketAnalytics(
      [ticket({ status: 'scheduled', resolved_at: null, closed_at: null })],
      [], [], references, 'day', DEFAULT_TICKET_AGE_SETTINGS, now,
    )
    expect(result.active).toBe(0)
    expect(result.statuses.scheduled).toBe(1)
  })
})

describe('waiting for the customer', () => {
  it('freezes resolution time while the ticket waits for the customer', () => {
    // Creado hace 300 -> esperando cliente hace 250 -> el cliente contesta (in_progress) hace 100 -> resuelto hace 10.
    const waitingTicket = ticket({ id: 'ticket-waiting', status: 'resolved', created_at: ago(300), resolved_at: ago(10), closed_at: null })
    const events: AnalyticsStatusEvent[] = [
      { ticket_id: 'ticket-waiting', created_at: ago(300), changes: { status: { from: null, to: 'open' } } },
      { ticket_id: 'ticket-waiting', created_at: ago(250), changes: { status: { from: 'open', to: 'waiting_customer' } } },
      { ticket_id: 'ticket-waiting', created_at: ago(100), changes: { status: { from: 'waiting_customer', to: 'in_progress' } } },
    ]
    const result = buildTicketAnalytics([waitingTicket], [], events, references, 'day', DEFAULT_TICKET_AGE_SETTINGS, now)
    expect(result.tickets[0].resolutionMinutes).toBe(140) // 290 - 150 esperando
    expect(result.tickets[0].slaResolutionMinutes).toBe(140)
  })
})
