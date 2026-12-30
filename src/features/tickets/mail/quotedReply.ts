// Un correo de Outlook que llega como respuesta trae, debajo del texto nuevo,
// todo el hilo anterior citado completo (encabezados "From:"/"De:", firmas,
// imágenes embebidas, y así recursivamente con cada respuesta previa). Como
// support_messages.body guarda ese texto tal cual (Graph no lo separa),
// mostrar el body completo de cada mensaje en el detalle del ticket repite
// -- y hace crecer -- el mismo texto una y otra vez conforme el hilo avanza.
//
// Esto detecta dónde empieza esa cita (el primer marcador de respuesta/reenvío
// que aparece, en Outlook en inglés o español, el separador de línea de
// Outlook, o el estilo de Gmail "El ... escribió:") y separa el mensaje en el
// texto nuevo (lo que la persona realmente escribió) y el resto del hilo
// citado, para que la UI muestre solo lo primero y deje lo segundo detrás de
// "Ver más". Es una heurística sobre texto plano -- no hay forma 100% segura
// de esto sin que Graph separe la cita por su cuenta, pero cubre los formatos
// vistos en producción.

const QUOTE_MARKERS: RegExp[] = [
  /^_{8,}\s*$/m, // separador de Outlook ("________________________________")
  /^[ \t]*(From|De|Von|Da):\s.+$/im, // encabezado "From:"/"De:" de la cita
  /^[ \t]*(On|El) .+\s(wrote|escribió):\s*$/im, // estilo Gmail
]

export type SplitReply = {
  latest: string
  quoted: string | null
}

export function splitQuotedReply(body: string): SplitReply {
  let cutIndex = -1
  for (const marker of QUOTE_MARKERS) {
    const match = marker.exec(body)
    if (match && (cutIndex === -1 || match.index < cutIndex)) {
      cutIndex = match.index
    }
  }

  if (cutIndex === -1) return { latest: body, quoted: null }

  const latest = body.slice(0, cutIndex).trimEnd()
  const quoted = body.slice(cutIndex).trim()

  // Si no queda texto nuevo (p. ej. un reenvío sin comentario propio), no
  // vale la pena partirlo -- se muestra el cuerpo completo tal cual.
  if (!latest) return { latest: body, quoted: null }

  return { latest, quoted }
}
