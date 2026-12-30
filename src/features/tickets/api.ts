import { fetchAll } from '../../lib/fetchAll'
import { supabase } from '../../lib/supabase'
import type {
  ActivityItem,
  Client,
  EmailIntakeItem,
  MessageDirection,
  SupportArea,
  SupportContact,
  SupportMember,
  SupportRole,
  TicketAttachment,
  TicketDetail,
  TicketEvent,
  TicketListItem,
  TicketMessage,
  TicketPriority,
  TicketRecord,
  TicketStatus,
} from './types'

const ATTACHMENT_BUCKET = 'support-attachments'
const MAX_FILE_SIZE = 10 * 1024 * 1024
const MAX_FILE_COUNT = 10
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf', 'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  'text/plain', 'text/csv', 'application/zip', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
])

function fail(context: string, error: unknown): never {
  const message = error instanceof Error
    ? error.message
    : typeof error === 'object' && error && 'message' in error
      ? String(error.message)
      : String(error)
  throw new Error(`${context}: ${message}`)
}

export type ReferenceData = {
  clients: Client[]
  contacts: SupportContact[]
  members: SupportMember[]
}

/** @param includeInactiveMembers true (Accesos): todo el equipo. false: solo quienes atienden tickets (activos, sin cuentas de pantalla). */
export async function fetchReferenceData(includeInactiveMembers = false): Promise<ReferenceData> {
  let memberQuery = supabase.from('support_members').select('*').order('display_name')
  if (!includeInactiveMembers) memberQuery = memberQuery.eq('is_active', true).neq('role', 'viewer')

  const [clientsResult, contactsResult, membersResult] = await Promise.all([
    supabase.from('cmdb_clients').select('id, name, created_at, logo_path').order('name'),
    fetchAll<SupportContact>((from, to) => supabase.from('support_contacts').select('*').order('name').order('id').range(from, to)),
    memberQuery,
  ])

  if (clientsResult.error) fail('No fue posible cargar los clientes', clientsResult.error)
  if (contactsResult.error) fail('No fue posible cargar los contactos', contactsResult.error)
  if (membersResult.error) fail('No fue posible cargar el equipo', membersResult.error)

  return {
    clients: (clientsResult.data ?? []) as Client[],
    contacts: (contactsResult.data ?? []) as SupportContact[],
    members: (membersResult.data ?? []) as SupportMember[],
  }
}

function enrichTickets(
  records: TicketRecord[],
  references: ReferenceData,
): TicketListItem[] {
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

/** Todos los pendientes, sin importar qué tan viejos sean, y los 500 terminados más recientes. */
export async function fetchTickets(): Promise<{ tickets: TicketListItem[]; references: ReferenceData }> {
  const [pending, finished, references] = await Promise.all([
    fetchAll<TicketRecord>((from, to) => supabase
      .from('support_tickets')
      .select('*')
      .not('status', 'in', '(resolved,closed)')
      .order('id')
      .range(from, to)),
    supabase
      .from('support_tickets')
      .select('*')
      .in('status', ['resolved', 'closed'])
      .order('last_activity_at', { ascending: false })
      .limit(500),
    fetchReferenceData(),
  ])
  const error = pending.error ?? finished.error
  if (error) fail('No fue posible cargar los tickets', error)
  const records = [...pending.data, ...(finished.data ?? []) as TicketRecord[]]
    .sort((a, b) => Date.parse(b.last_activity_at) - Date.parse(a.last_activity_at))
  return {
    tickets: enrichTickets(records, references),
    references,
  }
}

export async function fetchTicket(ticketId: string): Promise<{ ticket: TicketDetail; references: ReferenceData }> {
  const [ticketResult, messagesResult, attachmentsResult, eventsResult, references] = await Promise.all([
    supabase.from('support_tickets').select('*').eq('id', ticketId).single(),
    supabase.from('support_messages').select('*').eq('ticket_id', ticketId).order('occurred_at'),
    supabase
      .from('support_attachments')
      .select('*, support_messages!inner(ticket_id)')
      .eq('support_messages.ticket_id', ticketId)
      .order('created_at'),
    supabase.from('support_ticket_events').select('*').eq('ticket_id', ticketId).order('created_at'),
    fetchReferenceData(),
  ])

  if (ticketResult.error) fail('No fue posible cargar el ticket', ticketResult.error)
  if (messagesResult.error) fail('No fue posible cargar la conversación', messagesResult.error)
  if (attachmentsResult.error) fail('No fue posible cargar los archivos', attachmentsResult.error)
  if (eventsResult.error) fail('No fue posible cargar el historial', eventsResult.error)

  const [enriched] = enrichTickets([ticketResult.data as TicketRecord], references)
  const attachments = (attachmentsResult.data ?? []).map(({ support_messages: _relation, ...row }) => row)
  return {
    references,
    ticket: {
      ...enriched,
      messages: (messagesResult.data ?? []) as TicketMessage[],
      attachments: attachments as TicketAttachment[],
      events: (eventsResult.data ?? []) as TicketEvent[],
    },
  }
}

/** Solo el número de correos por clasificar (el modo pantalla no lee su contenido). */
export async function fetchNeedsTriageCount(): Promise<number> {
  const { data, error } = await supabase.rpc('support_needs_triage_count')
  if (error) fail('No fue posible contar los correos por clasificar', error)
  return Number(data ?? 0)
}

export async function fetchNeedsTriageIntake(): Promise<EmailIntakeItem[]> {
  const { data, error } = await supabase
    .from('support_email_intake')
    .select('id, mailbox_id, status, ticket_id, ticket:support_tickets(ticket_number), sender_name, sender_email, subject, body, suggested_priority, classification_category, classification_confidence, classification_reasoning, received_at')
    .eq('status', 'needs_triage')
    .order('received_at', { ascending: false })
    .limit(100)
  if (error) fail('No fue posible cargar los correos por clasificar', error)
  return (data ?? []) as unknown as EmailIntakeItem[]
}

export async function resolveEmailIntake(
  intakeId: string,
  clientId: string | null,
  priority: TicketPriority,
  assigneeUserId: string | null,
  contactName?: string,
  contactEmail?: string,
): Promise<CreatedTicket> {
  const { data, error } = await supabase.rpc('support_resolve_email_intake', {
    p_intake_id: intakeId,
    p_client_id: clientId,
    p_priority: priority,
    p_assignee_user_id: assigneeUserId,
    p_contact_name: contactName?.trim() || null,
    p_contact_email: contactEmail?.trim() || null,
  })
  if (error) fail('No fue posible resolver el correo', error)
  return data as CreatedTicket
}

export async function dismissEmailIntake(intakeId: string): Promise<void> {
  const { error } = await supabase.rpc('support_dismiss_email_intake', { p_intake_id: intakeId })
  if (error) fail('No fue posible descartar el correo', error)
}

// Descarte por volumen desde la cola principal. Una sola transacción en el
// servidor en vez de N llamadas -- regresa cuántos se descartaron de verdad,
// que puede ser menos de los seleccionados si alguien más resolvió uno
// mientras tanto (ver 20260928).
export async function dismissEmailIntakes(intakeIds: string[]): Promise<number> {
  if (intakeIds.length === 0) return 0
  const { data, error } = await supabase.rpc('support_dismiss_email_intakes', { p_intake_ids: intakeIds })
  if (error) fail('No fue posible descartar los correos', error)
  return (data as number | null) ?? 0
}

export type CreateTicketInput = {
  clientId: string
  contactName: string
  contactEmail: string
  contactPhone?: string
  subject: string
  body: string
  priority: TicketPriority
  assigneeUserId: string | null
}

export type CreatedTicket = {
  ticket_id: string
  ticket_number: number
  initial_message_id: string
}

export async function createTicket(input: CreateTicketInput): Promise<CreatedTicket> {
  const { data, error } = await supabase.rpc('support_create_ticket', {
    p_client_id: input.clientId,
    p_contact_name: input.contactName.trim(),
    p_contact_email: input.contactEmail.trim().toLowerCase(),
    p_contact_phone: input.contactPhone?.trim() || null,
    p_subject: input.subject.trim(),
    p_initial_body: input.body.trim(),
    p_priority: input.priority,
    p_assignee_user_id: input.assigneeUserId,
  })
  if (error) fail('No fue posible crear el ticket', error)
  return data as CreatedTicket
}

export async function updateTicket(
  ticketId: string,
  changes: Partial<Pick<TicketRecord, 'status' | 'priority' | 'assignee_user_id' | 'subject' | 'scheduled_for' | 'resolution_note'>>,
): Promise<void> {
  const { error } = await supabase.from('support_tickets').update(changes).eq('id', ticketId)
  if (error) fail('No fue posible actualizar el ticket', error)
}

/**
 * Cierre o resolución masiva desde la cola (solo supervisores, lo exige el
 * RPC support_bulk_set_status). Los triggers corren por fila: cada ticket
 * recibe su closed_at/resolved_at, status_changed_at y su evento en el
 * historial, igual que uno por uno. Devuelve cuántos cambiaron (los que ya
 * tenían ese estado no cuentan). La explicación de la solución es una sola
 * para todo el grupo.
 */
export async function updateTicketsStatus(ticketIds: string[], status: Extract<TicketStatus, 'resolved' | 'closed'>, resolutionNote: string): Promise<number> {
  if (ticketIds.length === 0) return 0
  const { data, error } = await supabase.rpc('support_bulk_set_status', { p_ticket_ids: ticketIds, p_status: status, p_resolution_note: resolutionNote.trim() })
  if (error) fail(status === 'closed' ? 'No fue posible cerrar los tickets' : 'No fue posible resolver los tickets', error)
  return (data as number | null) ?? 0
}

/** Últimos tickets nuevos y cerrados/resueltos, para el banner de actividad. */
export async function fetchRecentActivity(limit = 30): Promise<ActivityItem[]> {
  const { data, error } = await supabase.rpc('support_recent_activity', { p_limit: limit })
  if (error) fail('No fue posible cargar la actividad reciente', error)
  return (data ?? []) as ActivityItem[]
}

/** Cuántos tickets en curso (ni resueltos ni cerrados) tiene asignados alguien: contador de "Mis tickets". */
export async function fetchMyActiveCount(userId: string): Promise<number> {
  const { count, error } = await supabase
    .from('support_tickets')
    .select('id', { count: 'exact', head: true })
    .eq('assignee_user_id', userId)
    .not('status', 'in', '(resolved,closed)')
  if (error) fail('No fue posible contar tus tickets', error)
  return count ?? 0
}

export type AssignmentAlert = {
  ticketId: string
  ticketNumber: number
  subject: string
  clientName: string | null
  actorName: string | null
}

/** Datos del aviso "Federico te asignó TIK-000177": el evento de Realtime solo trae ids. */
export async function fetchAssignmentAlert(ticketId: string, actorUserId: string | null): Promise<AssignmentAlert> {
  const { data: ticket, error } = await supabase.from('support_tickets').select('id, ticket_number, subject, client_id').eq('id', ticketId).single()
  if (error) fail('No fue posible cargar el ticket asignado', error)
  const [client, actor] = await Promise.all([
    supabase.from('cmdb_clients').select('name').eq('id', ticket.client_id).maybeSingle(),
    actorUserId ? supabase.from('support_members').select('display_name, email').eq('user_id', actorUserId).maybeSingle() : Promise.resolve({ data: null }),
  ])
  return {
    ticketId: ticket.id,
    ticketNumber: ticket.ticket_number,
    subject: ticket.subject,
    clientName: client.data?.name ?? null,
    actorName: actor.data ? actor.data.display_name || actor.data.email : null,
  }
}

export type ReassignContactInput =
  | { ticketId: string; mode: 'existing'; contactId: string }
  | { ticketId: string; mode: 'new'; name: string; email: string; phone?: string }

export async function reassignTicketContact(input: ReassignContactInput): Promise<void> {
  const { error } = await supabase.rpc('support_reassign_ticket_contact', {
    p_ticket_id: input.ticketId,
    p_contact_id: input.mode === 'existing' ? input.contactId : null,
    p_new_contact_name: input.mode === 'new' ? input.name.trim() : null,
    p_new_contact_email: input.mode === 'new' ? input.email.trim() : null,
    p_new_contact_phone: input.mode === 'new' ? (input.phone?.trim() || null) : null,
  })
  if (error) fail('No fue posible cambiar el contacto', error)
}

export async function addManualMessage(
  ticketId: string,
  direction: Extract<MessageDirection, 'inbound' | 'internal'>,
  body: string,
  occurredAt?: string,
): Promise<TicketMessage> {
  const { data, error } = await supabase.rpc('support_add_manual_message', {
    p_ticket_id: ticketId,
    p_direction: direction,
    p_body: body.trim(),
    p_occurred_at: occurredAt || new Date().toISOString(),
  })
  if (error) fail('No fue posible registrar el mensaje', error)
  return data as TicketMessage
}

export async function createOutboundDraft(ticketId: string, body: string): Promise<TicketMessage> {
  const { data, error } = await supabase.rpc('support_create_outbound_draft', {
    p_ticket_id: ticketId,
    p_body: body.trim(),
  })
  if (error) fail('No fue posible preparar la respuesta', error)
  return data as TicketMessage
}

export type GraphReplyResult = { graphAvailable: boolean; webLink?: string }

// Crea (o reutiliza, si ya había uno sin enviar para esta conversación) un
// borrador real de Reply All vía Microsoft Graph sobre el correo entrante más
// reciente del ticket -- mismo hilo, mismo To/CC (incluye el caso replyTo,
// que Graph resuelve solo), con el texto del agente ya insertado sobre la
// cita del mensaje original. graphAvailable: false significa que el ticket no
// tiene un correo real de Graph al cual enlazar (no es un error); TicketDetailPage
// cae de vuelta a mailto: en ese caso, y también si esto truena (p. ej. el
// permiso Mail.ReadWrite todavía no está activo en Entra ID).
export async function createGraphReplyAllDraft(ticketId: string, body: string): Promise<GraphReplyResult> {
  const { data, error } = await supabase.functions.invoke('outlook-create-reply', { body: { ticketId, body } })
  if (error) fail('No fue posible preparar el Reply All en Outlook', error)
  return data as GraphReplyResult
}

export async function confirmOutboundSent(messageId: string, waitForCustomer = true): Promise<void> {
  const { error } = await supabase.rpc('support_confirm_outbound_sent', {
    p_message_id: messageId,
    p_wait_for_customer: waitForCustomer,
  })
  if (error) fail('No fue posible confirmar la respuesta', error)
}

export async function deleteDraftMessage(messageId: string): Promise<void> {
  const { data, error } = await supabase.rpc('support_delete_draft_message', { p_message_id: messageId })
  if (error) fail('No fue posible eliminar el borrador', error)

  const removedAttachments = (data as { removed_attachments?: { storage_bucket: string; storage_path: string }[] } | null)?.removed_attachments ?? []
  const pathsByBucket = new Map<string, string[]>()
  for (const attachment of removedAttachments) {
    pathsByBucket.set(attachment.storage_bucket, [...(pathsByBucket.get(attachment.storage_bucket) ?? []), attachment.storage_path])
  }
  // Best-effort: el mensaje ya se borró aunque esto falle (p. ej. un supervisor
  // borrando el borrador de otro agente no es owner_id del archivo en storage).
  for (const [bucket, paths] of pathsByBucket) {
    await supabase.storage.from(bucket).remove(paths)
  }
}

function safeFilename(filename: string): string {
  const normalized = filename.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  return normalized.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || 'archivo'
}

export function validateAttachments(files: File[]): void {
  if (files.length > MAX_FILE_COUNT) throw new Error(`Puedes adjuntar hasta ${MAX_FILE_COUNT} archivos por mensaje.`)
  const oversized = files.find(file => file.size > MAX_FILE_SIZE)
  if (oversized) throw new Error(`${oversized.name} supera el límite de 10 MB.`)
  const unsupported = files.find(file => !ALLOWED_MIME_TYPES.has(file.type))
  if (unsupported) throw new Error(`${unsupported.name} tiene un tipo de archivo no permitido.`)
}

export async function uploadAttachments(
  ticketId: string,
  messageId: string,
  files: File[],
  userId: string,
): Promise<void> {
  validateAttachments(files)
  for (const file of files) {
    const path = `${ticketId}/${messageId}/${crypto.randomUUID()}-${safeFilename(file.name)}`
    const { error: uploadError } = await supabase.storage.from(ATTACHMENT_BUCKET).upload(path, file, {
      cacheControl: '3600',
      contentType: file.type,
      upsert: false,
    })
    if (uploadError) fail(`No fue posible subir ${file.name}`, uploadError)

    const { error: metadataError } = await supabase.from('support_attachments').insert({
      message_id: messageId,
      storage_bucket: ATTACHMENT_BUCKET,
      storage_path: path,
      original_filename: file.name,
      mime_type: file.type || null,
      size_bytes: file.size,
      uploaded_by_user_id: userId,
    })
    if (metadataError) {
      await supabase.storage.from(ATTACHMENT_BUCKET).remove([path])
      fail(`No fue posible registrar ${file.name}`, metadataError)
    }
  }
}

export async function getAttachmentUrl(attachment: TicketAttachment): Promise<string> {
  const { data, error } = await supabase.storage
    .from(attachment.storage_bucket)
    .createSignedUrl(attachment.storage_path, 60)
  if (error) fail('No fue posible preparar la descarga', error)
  return data.signedUrl
}

// Solo supervisores: los miembros de las dos áreas (la tabla solo deja ver los de la propia).
export async function listAllMembers(): Promise<SupportMember[]> {
  const { data, error } = await supabase.rpc('support_list_members')
  if (error) fail('No fue posible cargar el equipo', error)
  return (data ?? []) as SupportMember[]
}

export async function authorizeMember(email: string, role: SupportRole, displayName: string, area: SupportArea): Promise<void> {
  const { error } = await supabase.rpc('support_authorize_member', {
    p_email: email.trim().toLowerCase(),
    p_role: role,
    p_display_name: displayName.trim(),
    p_area: area,
  })
  if (error) fail('No fue posible autorizar al usuario', error)
}

export async function moveTicketArea(ticketId: string, area: SupportArea): Promise<void> {
  const { error } = await supabase.rpc('support_move_ticket_area', { p_ticket_id: ticketId, p_area: area })
  if (error) fail('No fue posible mover el ticket', error)
}

export async function updateMember(
  userId: string,
  role: SupportRole,
  isActive: boolean,
  displayName: string,
  area: SupportArea,
): Promise<void> {
  const { error } = await supabase.rpc('support_update_member', {
    p_user_id: userId,
    p_role: role,
    p_is_active: isActive,
    p_display_name: displayName.trim(),
    p_area: area,
  })
  if (error) fail('No fue posible actualizar el acceso', error)
}

export const TICKET_STATUSES: TicketStatus[] = ['open', 'in_progress', 'waiting_customer', 'scheduled', 'resolved', 'closed']
export const TICKET_PRIORITIES: TicketPriority[] = ['low', 'normal', 'high', 'urgent']
