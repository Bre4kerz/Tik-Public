import { describe, expect, it } from 'vitest'
import { DEFAULT_TICKET_AGE_SETTINGS } from '../settings/ticketAge'
import type { ReferenceData } from '../tickets/api'
import type { TicketListItem } from '../tickets/types'
import { analyticsStart, buildTicketAnalytics, type AnalyticsMessage, type AnalyticsStatusEvent } from './calculations'

const now = new Date('2026-11-09T18:30:00')
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString()
const references = {
  clients: [],
  contacts: [],
  members: [{ user_id: 'fed', email: 'f@example.com', display_name: 'Federico', role: 'agent', area: 'servers', is_active: true, created_at: ago(9000), updated_at: ago(9000) }],
} satisfies ReferenceData

function ticket(id: string, createdMinutesAgo: number): TicketListItem {
  return {
    id, ticket_number: 1, client_id: 'c', requester_contact_id: 'r', subject: 's', status: 'in_progress', priority: 'normal',
    assignee_user_id: 'fed', created_by_user_id: null, updated_by_user_id: 'fed', created_at: ago(createdMinutesAgo), updated_at: ago(1),
    last_activity_at: ago(1), status_changed_at: ago(1), resolved_at: null, closed_at: null, scheduled_for: null, area: 'servers', level: null, ai_recommendation: null,
    resolution_note: null, assigned_by_user_id: null, assigned_at: null, client: null, requester: null, assignee: null, assignedBy: null,
  } as TicketListItem
}

describe('first attention', () => {
  it('counts a status change by a person, an internal note or a reply, whichever comes first', () => {
    const events: AnalyticsStatusEvent[] = [
      { ticket_id: 'a', created_at: ago(118), changes: { status: { from: 'open', to: 'in_progress' } }, actor_user_id: 'fed' },
      // Automático (sincronización): no cuenta.
      { ticket_id: 'b', created_at: ago(119), changes: { status: { from: 'resolved', to: 'in_progress' } }, actor_user_id: null },
    ]
    const messages: AnalyticsMessage[] = [
      { ticket_id: 'a', direction: 'outbound', delivery_status: 'accepted', sender_user_id: 'fed', occurred_at: ago(60) },
      { ticket_id: 'b', direction: 'internal', delivery_status: null, sender_user_id: 'fed', occurred_at: ago(115) },
      // Nota interna sin autor (correo del equipo sincronizado): no cuenta.
      { ticket_id: 'c', direction: 'internal', delivery_status: null, sender_user_id: null, occurred_at: ago(119) },
    ]
    const result = buildTicketAnalytics([ticket('a', 120), ticket('b', 120), ticket('c', 120)], messages, events, references, 'today', DEFAULT_TICKET_AGE_SETTINGS, now)
    const byId = new Map(result.tickets.map(item => [item.id, item]))
    expect(byId.get('a')?.firstResponseMinutes).toBe(2)
    expect(byId.get('b')?.firstResponseMinutes).toBe(5)
    expect(byId.get('c')?.firstResponseMinutes).toBeNull()
    expect(result.agentCards[0].responsesSent).toBe(1)
    // Mediana de 2 y 5 min.
    expect(result.agentCards[0].medianResponseMinutes).toBe(3.5)
  })

  it('"today" starts at midnight and groups by hour', () => {
    expect(analyticsStart('today', now).getHours()).toBe(0)
    const result = buildTicketAnalytics([ticket('a', 60), ticket('old', 60 * 24)], [], [], references, 'today', DEFAULT_TICKET_AGE_SETTINGS, now)
    expect(result.total).toBe(1)
    expect(result.trend).toHaveLength(19)
    expect(result.trend[17]).toMatchObject({ label: '17 h', created: 1 })
  })
})
