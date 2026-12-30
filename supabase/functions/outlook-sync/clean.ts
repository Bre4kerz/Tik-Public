// Limpieza del cuerpo de un correo (2026-11-10). Funciones puras, sin Deno, para
// poder probarlas con vitest. La llamada a Claude vive en index.ts.
//
// Flujo: uniqueBody de Graph (solo lo nuevo de ese correo) -> limpieza fija
// (aviso CAUTION, [cid:...], <mailto:...>) -> Claude quita firma, despedida con
// datos de contacto y avisos legales -> isExtractive() comprueba que Claude solo
// BORRÓ: cada línea que devuelve tiene que existir en el texto de entrada.

const CAUTION_BANNER = /CAUTION:\s*This email originated from outside[\s\S]*?content is safe\.?/gi

/** Lo que se puede quitar sin IA: el aviso de correo externo, imágenes embebidas, mailto duplicados. */
export function stripFixed(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(CAUTION_BANNER, '')
    .replace(/\[cid:[^\]]*\]/gi, '')
    .replace(/<mailto:[^>]*>/gi, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// Mismo criterio que src/features/tickets/mail/quotedReply.ts: dónde empieza el
// hilo citado. Solo se usa cuando no hay uniqueBody (correos ya guardados).
const QUOTE_MARKERS: RegExp[] = [
  /^_{8,}\s*$/m,
  /^[ \t]*(From|De|Von|Da):\s.+$/im,
  /^[ \t]*(On|El) .+\s(wrote|escribió):\s*$/im,
]

export function withoutQuotedThread(body: string): string {
  let cut = -1
  for (const marker of QUOTE_MARKERS) {
    const match = marker.exec(body)
    if (match && (cut === -1 || match.index < cut)) cut = match.index
  }
  if (cut <= 0) return body
  const latest = body.slice(0, cut).trimEnd()
  return latest || body
}

function normalizeLine(line: string): string {
  return line.replace(/\s+/g, ' ').trim().toLowerCase()
}

/** true si cada línea no vacía de `output` aparece tal cual (salvo espacios) en `source`. */
export function isExtractive(output: string, source: string): boolean {
  const haystack = normalizeLine(source)
  const lines = output.split('\n').map(normalizeLine).filter(Boolean)
  if (lines.length === 0) return false
  return lines.every(line => haystack.includes(line))
}

export const CLEAN_SYSTEM = 'Recibes el texto de UN correo de una mesa de soporte de TI. Devuelve SOLO lo que la persona escribió en este correo: saludo, mensaje y despedida corta (por ejemplo "Saludos," y su nombre). QUITA: la firma con cargo, empresa, teléfonos, correos, direcciones, redes sociales, logos o URLs de la firma; avisos legales o de confidencialidad; avisos de seguridad; respuestas automáticas añadidas por el servidor; y cualquier correo anterior citado. REGLAS ESTRICTAS: no reescribas, no resumas, no traduzcas, no corrijas ortografía ni agregues nada; copia las líneas que se quedan exactamente como vienen, en el mismo orden. Conserva datos técnicos del mensaje (IPs, rutas, links que la persona compartió, usuarios, números de pedido). Si no hay nada que quitar, devuelve el texto igual.'

export const CLEAN_JSON_SCHEMA = {
  type: 'object',
  properties: { body: { type: 'string' } },
  required: ['body'],
  additionalProperties: false,
}
