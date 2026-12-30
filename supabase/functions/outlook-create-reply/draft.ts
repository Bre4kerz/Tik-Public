/**
 * Cambia lo que hay entre los dos marcadores (incluidos) por `replacement`;
 * null si el borrador no los tiene. El reemplazo va como función para que un
 * `$` escrito por el agente no se interprete como patrón.
 */
export function replaceBetween(content: string, start: string, end: string, replacement: string): string | null {
  const from = content.indexOf(start)
  const to = from === -1 ? -1 : content.indexOf(end, from + start.length)
  if (to === -1) return null
  return content.slice(0, from) + replacement + content.slice(to + end.length)
}
