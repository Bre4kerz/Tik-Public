import { supabase } from '../../lib/supabase'
import { fetchReferenceData, type ReferenceData } from '../tickets/api'
import type { TicketListItem, TicketRecord } from '../tickets/types'
import type { AnalyticsMessage, AnalyticsStatusEvent } from './calculations'

const PAGE_SIZE = 1000
const ID_CHUNK_SIZE = 80

async function fetchTicketRecords(since: Date): Promise<TicketRecord[]> {
  const records: TicketRecord[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const sinceIso = since.toISOString()
    const { data, error } = await supabase.from('support_tickets').select('*').or(`created_at.gte.${sinceIso},resolved_at.gte.${sinceIso},closed_at.gte.${sinceIso}`).order('created_at').range(from, from + PAGE_SIZE - 1)
    if (error) throw new Error(`No fue posible cargar los tickets para estadísticas: ${error.message}`)
    const page = (data ?? []) as TicketRecord[]
    records.push(...page)
    if (page.length < PAGE_SIZE) break
  }
  return records
}

// Respuestas enviadas al cliente y notas internas escritas por un miembro: las dos
// cuentan como primera atención (ver firstResponses en calculations.ts).
async function fetchTeamMessages(ticketIds: string[]): Promise<AnalyticsMessage[]> {
  const messages: AnalyticsMessage[] = []
  for (let chunkStart = 0; chunkStart < ticketIds.length; chunkStart += ID_CHUNK_SIZE) {
    const ids = ticketIds.slice(chunkStart, chunkStart + ID_CHUNK_SIZE)
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await supabase
        .from('support_messages')
        .select('ticket_id, direction, delivery_status, sender_user_id, occurred_at')
        .in('ticket_id', ids)
        .or('and(direction.eq.outbound,delivery_status.in.(manual_confirmed,accepted)),and(direction.eq.internal,sender_user_id.not.is.null)')
        .order('occurred_at')
        .range(from, from + PAGE_SIZE - 1)
      if (error) throw new Error(`No fue posible cargar los tiempos de respuesta: ${error.message}`)
      const page = (data ?? []) as AnalyticsMessage[]
      messages.push(...page)
      if (page.length < PAGE_SIZE) break
    }
  }
  return messages
}

// Solo trae ticket_id/created_at/changes -- lo mínimo para reconstruir cuánto
// tiempo pasó cada ticket en cada estado (ver scheduledMinutes en calculations.ts).
async function fetchStatusEvents(ticketIds: string[]): Promise<AnalyticsStatusEvent[]> {
  const events: AnalyticsStatusEvent[] = []
  for (let chunkStart = 0; chunkStart < ticketIds.length; chunkStart += ID_CHUNK_SIZE) {
    const ids = ticketIds.slice(chunkStart, chunkStart + ID_CHUNK_SIZE)
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await supabase
        .from('support_ticket_events')
        .select('ticket_id, created_at, changes, actor_user_id')
        .in('ticket_id', ids)
        .order('created_at')
        .range(from, from + PAGE_SIZE - 1)
      if (error) throw new Error(`No fue posible cargar el historial de estados: ${error.message}`)
      const page = (data ?? []) as AnalyticsStatusEvent[]
      events.push(...page)
      if (page.length < PAGE_SIZE) break
    }
  }
  return events
}

function enrich(records: TicketRecord[], references: ReferenceData): TicketListItem[] {
  const clients = new Map(references.clients.map(client => [client.id, client]))
  const contacts = new Map(references.contacts.map(contact => [contact.id, contact]))
  const members = new Map(references.members.map(member => [member.user_id, member]))
  return records.map(ticket => ({
    ...ticket,
    client: clients.get(ticket.client_id) ?? null,
    requester: contacts.get(ticket.requester_contact_id) ?? null,
    assignee: ticket.assignee_user_id ? members.get(ticket.assignee_user_id) ?? null : null,
    assignedBy: ticket.assigned_by_user_id ? members.get(ticket.assigned_by_user_id) ?? null : null,
  }))
}

export async function fetchAnalyticsData(since: Date): Promise<{ tickets: TicketListItem[]; messages: AnalyticsMessage[]; events: AnalyticsStatusEvent[]; references: ReferenceData }> {
  const [records, references] = await Promise.all([fetchTicketRecords(since), fetchReferenceData()])
  const ticketIds = records.map(ticket => ticket.id)
  const [messages, events] = ticketIds.length
    ? await Promise.all([fetchTeamMessages(ticketIds), fetchStatusEvents(ticketIds)])
    : [[], []]
  return { tickets: enrich(records, references), messages, events, references }
}
