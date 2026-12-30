import { ACTIVE_TICKET_STATUSES, type TicketStatus } from '../tickets/types'
import { businessMinutesBetweenMs, formatWorkDuration } from '../../shared/businessHours'

export type TicketAgeSettings = {
  fresh_until_minutes: number
  warning_from_minutes: number
  danger_from_minutes: number
  critical_from_minutes: number
  fresh_color: string
  warning_color: string
  danger_color: string
  critical_color: string
}

export type TicketAgeLevel = 'fresh' | 'warning' | 'danger' | 'critical'

export const DEFAULT_TICKET_AGE_SETTINGS: TicketAgeSettings = {
  fresh_until_minutes: 30,
  warning_from_minutes: 120,
  danger_from_minutes: 300,
  critical_from_minutes: 1440,
  fresh_color: '#23d3a2',
  warning_color: '#f6ba50',
  danger_color: '#ff6f79',
  critical_color: '#ff4050',
}

// `referenceAt` es el punto desde el que se cuenta la antigüedad -- hoy
// status_changed_at (se restablece con cada cambio de estado), no created_at,
// para que un ticket recién atendido vuelva a verse "fresco" en vez de
// quedarse en rojo/crítico para siempre solo por ser viejo.
// Solo cuenta el horario de atención (lun-vie 8:30-17:30, ver shared/businessHours.ts):
// un ticket no se pone rojo por pasar la noche o el fin de semana sin atender.
export function ticketAgeMinutes(referenceAt: string, now = Date.now()): number {
  return Math.floor(businessMinutesBetweenMs(new Date(referenceAt).getTime(), now))
}

/**
 * Esperando cliente congela el semáforo: la pelota está del lado del cliente. Cuando el
 * cliente contesta por correo, la base de datos (touch_ticket_from_message) pasa el ticket
 * a En progreso y la cuenta vuelve a correr desde ese momento.
 */
export function isTicketAgePaused(status: TicketStatus): boolean {
  return status === 'waiting_customer'
}

export function ticketAgeLevel(
  referenceAt: string,
  status: TicketStatus,
  settings: TicketAgeSettings,
  now = Date.now(),
): TicketAgeLevel | null {
  if (!ACTIVE_TICKET_STATUSES.includes(status) || isTicketAgePaused(status)) return null
  const minutes = ticketAgeMinutes(referenceAt, now)
  if (minutes >= settings.critical_from_minutes) return 'critical'
  if (minutes >= settings.danger_from_minutes) return 'danger'
  if (minutes >= settings.warning_from_minutes) return 'warning'
  if (minutes < settings.fresh_until_minutes) return 'fresh'
  return null
}

export function ticketAgeColor(level: TicketAgeLevel, settings: TicketAgeSettings): string {
  return settings[`${level}_color`]
}

/** Minutos hábiles como "45 min", "3 h 20 min" o "2 d háb. 4 h" (un día hábil = 9 h). */
export function formatTicketAge(minutes: number): string {
  return formatWorkDuration(minutes)
}

export function validateTicketAgeSettings(settings: TicketAgeSettings): string | null {
  const { fresh_until_minutes, warning_from_minutes, danger_from_minutes, critical_from_minutes } = settings
  if (![fresh_until_minutes, warning_from_minutes, danger_from_minutes, critical_from_minutes].every(Number.isInteger)) {
    return 'Todos los tiempos deben ser minutos enteros.'
  }
  if (fresh_until_minutes < 1) return 'El periodo verde debe ser mayor a cero.'
  if (!(fresh_until_minutes < warning_from_minutes && warning_from_minutes < danger_from_minutes && danger_from_minutes < critical_from_minutes)) {
    return 'Los tiempos deben aumentar en orden: verde, amarillo, rojo y crítico.'
  }
  const colors = [settings.fresh_color, settings.warning_color, settings.danger_color, settings.critical_color]
  if (!colors.every(color => /^#[0-9a-f]{6}$/i.test(color))) return 'Todos los colores deben usar formato hexadecimal.'
  return null
}
