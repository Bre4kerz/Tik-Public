import { describe, expect, it } from 'vitest'
import { DEFAULT_TICKET_AGE_SETTINGS } from '../settings/ticketAge'
import { myTickets } from './myTickets'
import type { TicketListItem } from './types'

const now = new Date('2026-10-19T18:00:00Z').getTime()
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString()

function ticket(id: string, overrides: Partial<TicketListItem> = {}): TicketListItem {
  return {
    id, ticket_number: 1, client_id: 'c', requester_contact_id: 'r', subject: id,
    status: 'open', priority: 'normal', assignee_user_id: 'yo', created_by_user_id: null, updated_by_user_id: null,
    created_at: ago(60), updated_at: ago(60), last_activity_at: ago(60), status_changed_at: ago(60),
    resolved_at: null, closed_at: null, scheduled_for: null, ai_recommendation: null, resolution_note: null,
    client: null, requester: null, assignee: null, ...overrides,
  } as TicketListItem
}

describe('myTickets', () => {
  it('solo lo asignado a esa persona y que sigue en curso', () => {
    const ids = myTickets([
      ticket('mio'),
      ticket('de-otro', { assignee_user_id: 'otro' }),
      ticket('sin-asignar', { assignee_user_id: null }),
      ticket('resuelto', { status: 'resolved' }),
      ticket('cerrado', { status: 'closed' }),
      ticket('esperando', { status: 'waiting_customer' }),
    ], 'yo', DEFAULT_TICKET_AGE_SETTINGS, now).map(item => item.id)

    expect(ids.sort()).toEqual(['esperando', 'mio'])
  })

  it('urgentes primero y los agendados a futuro al final, del más próximo al más lejano', () => {
    const ids = myTickets([
      ticket('agendado-lejos', { status: 'scheduled', scheduled_for: new Date(now + 5 * 86_400_000).toISOString() }),
      ticket('normal'),
      ticket('agendado-pronto', { status: 'scheduled', scheduled_for: new Date(now + 86_400_000).toISOString() }),
      ticket('urgente', { priority: 'urgent' }),
      ticket('agendado-vencido', { status: 'scheduled', scheduled_for: ago(120) }),
    ], 'yo', DEFAULT_TICKET_AGE_SETTINGS, now).map(item => item.id)

    expect(ids[0]).toBe('urgente')
    expect(ids.slice(-2)).toEqual(['agendado-pronto', 'agendado-lejos'])
    expect(ids).toContain('agendado-vencido')
    expect(ids).toHaveLength(5)
  })
})
