import { PRIORITY_LABELS, STATUS_LABELS, type TicketPriority, type TicketStatus } from '../types'
import type { ReferenceData } from '../api'
import type { GlassOption } from '../../../shared/ui/GlassSelect'

/** Opciones de prioridad para GlassSelect (el desplegable con vidrio). */
export function priorityOptions(): GlassOption[] {
  return (Object.keys(PRIORITY_LABELS) as TicketPriority[]).map(value => ({ value, label: PRIORITY_LABELS[value] }))
}

/** Opciones de estado para GlassSelect. */
export function statusOptions(): GlassOption[] {
  return (Object.keys(STATUS_LABELS) as TicketStatus[]).map(value => ({ value, label: STATUS_LABELS[value] }))
}

/** Responsables: miembros del equipo por nombre (o correo si no tienen nombre). `emptyLabel` null = sin opción vacía. */
export function memberOptions(members: ReferenceData['members'], emptyLabel: string | null = 'Sin asignar'): GlassOption[] {
  return [
    ...(emptyLabel !== null ? [{ value: '', label: emptyLabel }] : []),
    ...members.map(member => ({ value: member.user_id, label: member.display_name || member.email })),
  ]
}

/** Clientes para GlassSelect, ya vienen ordenados por nombre desde fetchReferenceData. */
export function clientOptions(clients: ReferenceData['clients']): GlassOption[] {
  return clients.map(client => ({ value: client.id, label: client.name }))
}
