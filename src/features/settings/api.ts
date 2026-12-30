import { supabase } from '../../lib/supabase'
import { DEFAULT_TICKET_AGE_SETTINGS, type TicketAgeSettings } from './ticketAge'

export type IgnoreMatchType = 'sender' | 'domain'

export type IgnoredSender = {
  id: string
  match_type: IgnoreMatchType
  pattern: string
  reason: string | null
  created_at: string
}

function isMissingSettingsTable(error: { code?: string; message?: string }): boolean {
  return error.code === '42P01' || error.code === 'PGRST205' || Boolean(error.message?.includes('support_sla_settings'))
}

export async function fetchTicketAgeSettings(): Promise<TicketAgeSettings> {
  const { data, error } = await supabase
    .from('support_sla_settings')
    .select('fresh_until_minutes, warning_from_minutes, danger_from_minutes, critical_from_minutes, fresh_color, warning_color, danger_color, critical_color')
    .eq('id', true)
    .maybeSingle()

  if (error) {
    if (isMissingSettingsTable(error)) return DEFAULT_TICKET_AGE_SETTINGS
    throw new Error(`No fue posible cargar la configuración de colores: ${error.message}`)
  }
  return data ? data as TicketAgeSettings : DEFAULT_TICKET_AGE_SETTINGS
}

export async function updateTicketAgeSettings(settings: TicketAgeSettings): Promise<TicketAgeSettings> {
  const { data, error } = await supabase.rpc('support_update_sla_settings', {
    p_fresh_until_minutes: settings.fresh_until_minutes,
    p_warning_from_minutes: settings.warning_from_minutes,
    p_danger_from_minutes: settings.danger_from_minutes,
    p_critical_from_minutes: settings.critical_from_minutes,
    p_fresh_color: settings.fresh_color,
    p_warning_color: settings.warning_color,
    p_danger_color: settings.danger_color,
    p_critical_color: settings.critical_color,
  })
  if (error) throw new Error(`No fue posible guardar la configuración: ${error.message}`)
  return data as TicketAgeSettings
}

export async function fetchIgnoredSenders(): Promise<IgnoredSender[]> {
  const { data, error } = await supabase
    .from('support_ignored_senders')
    .select('id, match_type, pattern, reason, created_at')
    .order('created_at', { ascending: false })
  if (error) throw new Error(`No fue posible cargar los remitentes ignorados: ${error.message}`)
  return (data ?? []) as IgnoredSender[]
}

export async function addIgnoredSender(matchType: IgnoreMatchType, pattern: string, reason?: string): Promise<IgnoredSender> {
  const { data, error } = await supabase.rpc('support_add_ignored_sender', {
    p_match_type: matchType,
    p_pattern: pattern.trim(),
    p_reason: reason?.trim() || null,
  })
  if (error) throw new Error(`No fue posible agregar la regla: ${error.message}`)
  return data as IgnoredSender
}

export async function removeIgnoredSender(id: string): Promise<void> {
  const { error } = await supabase.rpc('support_remove_ignored_sender', { p_id: id })
  if (error) throw new Error(`No fue posible quitar la regla: ${error.message}`)
}
