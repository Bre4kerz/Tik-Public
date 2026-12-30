export type SupportArea = 'servers' | 'helpdesk'

type Recipient = { emailAddress?: { address?: string } }

// Primera dirección Para/CC que pertenece a un área (tabla support_area_addresses).
export function recipientArea(recipients: Recipient[], areaByAddress: Map<string, SupportArea>): SupportArea | null {
  for (const recipient of recipients) {
    const area = areaByAddress.get(recipient.emailAddress?.address?.toLowerCase() ?? '')
    if (area) return area
  }
  return null
}

// Área de un hilo nuevo: el nivel si la IA está segura (L1 -> helpdesk, L2/L3 ->
// servers); si no, el buzón al que llegó; si tampoco, servers.
export function areaFor(
  level: { level: 1 | 2 | 3; level_confidence: number } | null,
  fromRecipients: SupportArea | null,
  threshold: number,
): SupportArea {
  if (level && level.level_confidence >= threshold) return level.level === 1 ? 'helpdesk' : 'servers'
  return fromRecipients ?? 'servers'
}
