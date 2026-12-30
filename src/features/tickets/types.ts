/** viewer = cuenta de pantalla (TV): solo ve el modo pantalla, no atiende tickets. */
export type SupportRole = 'agent' | 'supervisor' | 'viewer'
export type TicketStatus = 'open' | 'in_progress' | 'waiting_customer' | 'scheduled' | 'resolved' | 'closed'
export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent'
export type MessageDirection = 'inbound' | 'outbound' | 'internal'
export type DeliveryStatus = 'received' | 'draft' | 'manual_confirmed' | 'accepted' | 'failed' | 'unknown'

/** Cada cuenta pertenece a una sola área y solo ve lo de esa área (RLS). */
export type SupportArea = 'servers' | 'helpdesk'
export const AREA_LABELS: Record<SupportArea, string> = { servers: 'Servers', helpdesk: 'Helpdesk' }

export type SupportMember = {
  user_id: string
  email: string
  display_name: string
  role: SupportRole
  area: SupportArea
  is_active: boolean
  created_at: string
  updated_at: string
}

export type Client = {
  id: string
  name: string
  created_at: string
  /** Archivo del logo en el bucket client-logos (compartido con DS); null = sin logo. */
  logo_path?: string | null
}

export type SupportContact = {
  id: string
  client_id: string
  name: string
  email: string
  phone: string | null
  is_active: boolean
  created_at: string
  updated_at: string
}

export type TicketRecord = {
  id: string
  ticket_number: number
  client_id: string
  requester_contact_id: string
  subject: string
  status: TicketStatus
  priority: TicketPriority
  assignee_user_id: string | null
  created_by_user_id: string | null
  updated_by_user_id: string | null
  created_at: string
  updated_at: string
  last_activity_at: string
  status_changed_at: string
  resolved_at: string | null
  closed_at: string | null
  scheduled_for: string | null
  area: SupportArea
  /** L1 a L3, de la IA o del último cambio de área; null en tickets creados a mano. */
  level: 1 | 2 | 3 | null
  // Sugerencia corta y accionable para el técnico ("Revisar los recursos del
  // servidor"), generada por la misma clasificación de Claude que ya corre
  // en outlook-sync -- solo para tickets que se crearon desde un correo
  // nuevo (null en tickets creados a mano o en respuestas sobre un hilo ya
  // existente, que no vuelven a pasar por clasificación).
  ai_recommendation: string | null
  // "¿Cómo se resolvió?": obligatoria al pasar de un estado en curso a
  // resuelto/cerrado (la exige el trigger, 20261019_resolution_note_and_activity).
  // Se limpia al reabrirse; las anteriores quedan en el historial.
  resolution_note: string | null
  // Quién puso al responsable actual y cuándo (trigger stamp_support_ticket_assignment).
  // NULL con responsable = asignación automática (sin sesión, p. ej. outlook-sync).
  assigned_by_user_id: string | null
  assigned_at: string | null
}

export type TicketMessage = {
  id: string
  ticket_id: string
  direction: MessageDirection
  channel: 'manual' | 'email'
  subject: string | null
  body: string
  /** Solo lo que la persona escribió (outlook-sync, sin firma ni hilo). null = mostrar body. */
  clean_body?: string | null
  sender_user_id: string | null
  sender_contact_id: string | null
  sender_email: string | null
  recipient_email: string | null
  delivery_status: DeliveryStatus | null
  provider: 'external_client' | 'microsoft_graph' | null
  provider_message_id: string | null
  recorded_by_user_id: string | null
  occurred_at: string
  created_at: string
}

export type TicketAttachment = {
  id: string
  message_id: string
  storage_bucket: 'support-attachments'
  storage_path: string
  original_filename: string
  mime_type: string | null
  size_bytes: number
  uploaded_by_user_id: string | null
  created_at: string
}

export type EmailIntakeStatus = 'queued' | 'processing' | 'imported' | 'needs_triage' | 'ignored' | 'failed'

export type EmailIntakeItem = {
  id: string
  mailbox_id: string
  status: EmailIntakeStatus
  ticket_id: string | null
  ticket: { ticket_number: number } | null
  sender_name: string | null
  sender_email: string | null
  subject: string | null
  body: string | null
  suggested_priority: TicketPriority | null
  classification_category: 'incidente' | 'consulta_general' | 'comercial' | 'otro' | null
  classification_confidence: number | null
  classification_reasoning: string | null
  received_at: string
}

export type TicketEvent = {
  id: number
  ticket_id: string
  event_type: 'ticket.created' | 'ticket.updated'
  actor_user_id: string | null
  changes: Record<string, { from: unknown; to: unknown }>
  created_at: string
}

export type TicketListItem = TicketRecord & {
  client: Client | null
  requester: SupportContact | null
  assignee: SupportMember | null
  assignedBy: SupportMember | null
}

export type TicketDetail = TicketListItem & {
  messages: TicketMessage[]
  attachments: TicketAttachment[]
  events: TicketEvent[]
}

export const STATUS_LABELS: Record<TicketStatus, string> = {
  open: 'Abierto',
  in_progress: 'En progreso',
  waiting_customer: 'Esperando cliente',
  scheduled: 'Agendado',
  resolved: 'Resuelto',
  closed: 'Cerrado',
}

// Estados que cuentan como "en curso" para backlog, color por antigüedad y
// KPIs de Analíticas. 'scheduled' se excluye a propósito (2026-09-11): un
// ticket agendado a varios días (p. ej. un apagado de servidores programado)
// no debe verse en rojo por antigüedad ni contar como pendiente mientras
// espera su fecha -- separarlo de 'waiting_customer' es justo para que no
// distorsione esas métricas. Única fuente de verdad -- no dupliques este
// arreglo en otro archivo.
export const ACTIVE_TICKET_STATUSES: TicketStatus[] = ['open', 'in_progress', 'waiting_customer']

export const PRIORITY_LABELS: Record<TicketPriority, string> = {
  low: 'Baja',
  normal: 'Normal',
  high: 'Alta',
  urgent: 'Urgente',
}

// Mínimo que exige el trigger para la explicación de la solución.
export const RESOLUTION_NOTE_MIN = 10

/** Resuelto o cerrado: ya salió de la cola. */
export function isDoneStatus(status: TicketStatus): boolean {
  return status === 'resolved' || status === 'closed'
}

/** Una fila de support_recent_activity(): ticket nuevo o que salió de la cola. */
export type ActivityItem = {
  id: number
  kind: 'created' | 'resolved' | 'closed'
  ticket_id: string
  ticket_number: number
  subject: string
  client_name: string | null
  actor_name: string | null
  resolution_note: string | null
  created_at: string
}

export function ticketFolio(ticketNumber: number): string {
  return `TIK-${String(ticketNumber).padStart(6, '0')}`
}
