import { describe, expect, it } from 'vitest'
import { DEFAULT_TICKET_AGE_SETTINGS } from '../settings/ticketAge'
import type { TicketListItem } from './types'
import { wallboardRows } from './wallboard'

const now = new Date('2026-09-23T18:00:00Z').getTime()
const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString()
const settings = DEFAULT_TICKET_AGE_SETTINGS

function ticket(overrides: Partial<TicketListItem>): TicketListItem {
  return {
    id: 't', ticket_number: 1, client_id: 'c', requester_contact_id: 'r', subject: 'Asunto',
    status: 'open', priority: 'normal', assignee_user_id: null, created_by_user_id: null, updated_by_user_id: null,
    created_at: minutesAgo(10), updated_at: minutesAgo(10), last_activity_at: minutesAgo(10), status_changed_at: minutesAgo(10),
    resolved_at: null, closed_at: null, scheduled_for: null, ai_recommendation: null, resolution_note: null,
    client: null, requester: null, assignee: null, ...overrides,
  } as TicketListItem
}

const ids = (tickets: TicketListItem[]) => wallboardRows(tickets, settings, now).map(row => row.ticket.id)

describe('wallboardRows', () => {
  it('pone los urgentes primero aunque sean más recientes', () => {
    expect(ids([
      ticket({ id: 'viejo-normal', status_changed_at: minutesAgo(settings.critical_from_minutes + 60) }),
      ticket({ id: 'nuevo-urgente', priority: 'urgent', status_changed_at: minutesAgo(5) }),
    ])).toEqual(['nuevo-urgente', 'viejo-normal'])
  })

  it('entre no urgentes, ordena por semáforo de antigüedad (crítico antes que atención)', () => {
    expect(ids([
      ticket({ id: 'atencion', status_changed_at: minutesAgo(settings.warning_from_minutes + 1) }),
      ticket({ id: 'critico', status_changed_at: minutesAgo(settings.critical_from_minutes + 1) }),
    ])).toEqual(['critico', 'atencion'])
  })

  it('con el mismo semáforo, la prioridad alta va antes que la normal', () => {
    const same = minutesAgo(settings.warning_from_minutes + 1)
    expect(ids([
      ticket({ id: 'normal', status_changed_at: same }),
      ticket({ id: 'alta', priority: 'high', status_changed_at: same }),
    ])).toEqual(['alta', 'normal'])
  })

  it('deja fuera resueltos, cerrados y agendados que aún no vencen; incluye agendados vencidos', () => {
    expect(ids([
      ticket({ id: 'resuelto', status: 'resolved' }),
      ticket({ id: 'cerrado', status: 'closed' }),
      ticket({ id: 'agendado-futuro', status: 'scheduled', scheduled_for: new Date(now + 86_400_000).toISOString() }),
      ticket({ id: 'agendado-vencido', status: 'scheduled', scheduled_for: minutesAgo(30) }),
      ticket({ id: 'abierto' }),
    ]).sort()).toEqual(['abierto', 'agendado-vencido'])
  })

  it('manda al final los que esperan al cliente, aunque sean urgentes o más viejos', () => {
    expect(ids([
      ticket({ id: 'en-pausa-urgente', status: 'waiting_customer', priority: 'urgent', status_changed_at: minutesAgo(settings.critical_from_minutes + 60) }),
      ticket({ id: 'activo-reciente', status_changed_at: minutesAgo(5) }),
    ])).toEqual(['activo-reciente', 'en-pausa-urgente'])
  })

  it('un ticket en pausa no tiene semáforo aunque lleve horas en ese estado', () => {
    const [row] = wallboardRows([ticket({ id: 'p', status: 'waiting_customer', status_changed_at: minutesAgo(settings.critical_from_minutes + 60) })], settings, now)
    expect(row.level).toBeNull()
  })
})
