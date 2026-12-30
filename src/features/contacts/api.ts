import { fetchAll } from '../../lib/fetchAll'
import { supabase } from '../../lib/supabase'
import type { SupportContact } from '../tickets/types'

export type ContactClient = { id: string; name: string }

export type ContactsData = {
  contacts: SupportContact[]
  clients: ContactClient[]
  /** Tickets por contacto (como solicitante). */
  ticketCounts: Record<string, number>
  /** Contactos con correos recibidos registrados (no se pueden eliminar). */
  withMessages: Set<string>
}

export async function fetchContactsData(): Promise<ContactsData> {
  const [contacts, clients, tickets, messages] = await Promise.all([
    fetchAll<SupportContact>((from, to) => supabase.from('support_contacts').select('*').order('name').order('id').range(from, to)),
    supabase.from('cmdb_clients').select('id, name').order('name'),
    fetchAll<{ requester_contact_id: string }>((from, to) => supabase.from('support_tickets').select('requester_contact_id').order('id').range(from, to)),
    fetchAll<{ sender_contact_id: string }>((from, to) => supabase.from('support_messages').select('sender_contact_id').not('sender_contact_id', 'is', null).order('id').range(from, to)),
  ])
  const error = contacts.error ?? clients.error ?? tickets.error ?? messages.error
  if (error) throw new Error(`No fue posible cargar los contactos: ${error.message}`)
  const ticketCounts: Record<string, number> = {}
  for (const row of tickets.data) {
    ticketCounts[row.requester_contact_id] = (ticketCounts[row.requester_contact_id] ?? 0) + 1
  }
  const withMessages = new Set(messages.data.map(row => row.sender_contact_id))
  return { contacts: contacts.data, clients: (clients.data ?? []) as ContactClient[], ticketCounts, withMessages }
}

export type ContactInput = {
  id: string | null
  clientId: string
  name: string
  email: string
  phone: string
  isActive: boolean
}

export async function saveContact(input: ContactInput): Promise<SupportContact> {
  const { data, error } = await supabase.rpc('support_save_contact', {
    p_contact_id: input.id,
    p_client_id: input.clientId,
    p_name: input.name.trim(),
    p_email: input.email.trim(),
    p_phone: input.phone.trim() || null,
    p_is_active: input.isActive,
  })
  if (error) throw new Error(`No fue posible guardar el contacto: ${error.message}`)
  return data as SupportContact
}

/** Correos activos en más de un cliente: por eso un correo nuevo se va a triage. */
export function sharedEmails(contacts: SupportContact[]): Map<string, number> {
  const clientsByEmail = new Map<string, Set<string>>()
  for (const contact of contacts) {
    if (!contact.is_active) continue
    const email = contact.email.toLowerCase()
    const set = clientsByEmail.get(email) ?? new Set<string>()
    set.add(contact.client_id)
    clientsByEmail.set(email, set)
  }
  const result = new Map<string, number>()
  for (const [email, set] of clientsByEmail) if (set.size > 1) result.set(email, set.size)
  return result
}

/** Solo contactos sin tickets ni correos registrados; los demás se desactivan. */
export async function deleteContact(id: string): Promise<void> {
  const { error } = await supabase.rpc('support_delete_contact', { p_contact_id: id })
  if (error) throw new Error(`No fue posible eliminar el contacto: ${error.message}`)
}
