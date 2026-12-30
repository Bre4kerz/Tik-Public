import { describe, expect, it } from 'vitest'
import { DEFAULT_TICKET_AGE_SETTINGS } from '../settings/ticketAge'
import type { ReferenceData } from '../tickets/api'
import type { TicketListItem } from '../tickets/types'
import { buildTicketAnalytics, type AnalyticsMessage, type AnalyticsStatusEvent } from './calculations'

const now = new Date('2026-11-09T18:00:00Z')
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString()
const references = { clients: [], contacts: [], members: [] } satisfies ReferenceData

const ticket = {
  id: 't1', ticket_number: 1, client_id: 'c', requester_contact_id: 'r', subject: 's', status: 'resolved', priority: 'normal',
  assignee_user_id: 'a', created_by_user_id: 'a', updated_by_user_id: 'a', created_at: ago(600), updated_at: ago(1), last_activity_at: ago(1),
  status_changed_at: ago(1), resolved_at: ago(100), closed_at: null, scheduled_for: null, area: 'servers', level: null, ai_recommendation: null, resolution_note: null,
  assigned_by_user_id: null, assigned_at: null, client: null, requester: null, assignee: null, assignedBy: null,
} satisfies TicketListItem

const events: AnalyticsStatusEvent[] = [
  { ticket_id: 't1', created_at: ago(400), changes: { status: { from: 'open', to: 'resolved' } } },
  { ticket_id: 't1', created_at: ago(300), changes: { status: { from: 'resolved', to: 'open' } } },
  { ticket_id: 't1', created_at: ago(100), changes: { status: { from: 'open', to: 'resolved' } } },
]
const reply = (minutesAgo: number): AnalyticsMessage => ({ ticket_id: 't1', direction: 'outbound', delivery_status: 'accepted', sender_user_id: 'a', occurred_at: ago(minutesAgo) })

describe('reopenings', () => {
  it('ignores a reopening resolved again without a new reply (e.g. a "thank you")', () => {
    const result = buildTicketAnalytics([ticket], [reply(500)], events, references, 'day', DEFAULT_TICKET_AGE_SETTINGS, now)
    expect(result.tickets[0].reopened).toBe(false)
  })

  it('counts a reopening that needed another reply', () => {
    const result = buildTicketAnalytics([ticket], [reply(500), reply(200)], events, references, 'day', DEFAULT_TICKET_AGE_SETTINGS, now)
    expect(result.tickets[0].reopened).toBe(true)
  })
})
