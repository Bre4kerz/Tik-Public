/*
  Horario de atención del equipo: lunes a viernes de 8:30 a 17:30 (hora local del
  navegador, la de México). Indicadores y los colores por antigüedad de la cola miden
  en minutos hábiles para que un ticket que llega el viernes en la tarde no sume el fin
  de semana completo.
  No considera días festivos.
*/

export const WORK_START_MINUTES = 8 * 60 + 30
export const WORK_END_MINUTES = 17 * 60 + 30
/** 0 = domingo ... 6 = sábado. */
export const WORK_DAYS = [1, 2, 3, 4, 5]
/** Minutos de una jornada (9 h). */
export const WORKDAY_MINUTES = WORK_END_MINUTES - WORK_START_MINUTES

const DAY_MS = 24 * 60 * 60_000

/** Minutos hábiles entre dos instantes (milisegundos). 0 si el fin es anterior al inicio. */
export function businessMinutesBetweenMs(startMs: number, endMs: number): number {
  if (!(endMs > startMs)) return 0
  let total = 0
  const day = new Date(startMs)
  day.setHours(0, 0, 0, 0)
  // Recorre día por día; las fechas locales absorben los cambios de horario.
  for (let guard = 0; day.getTime() < endMs && guard < 3700; guard++) {
    if (WORK_DAYS.includes(day.getDay())) {
      const open = new Date(day)
      open.setHours(0, WORK_START_MINUTES, 0, 0)
      const close = new Date(day)
      close.setHours(0, WORK_END_MINUTES, 0, 0)
      const from = Math.max(startMs, open.getTime())
      const to = Math.min(endMs, close.getTime())
      if (to > from) total += (to - from) / 60_000
    }
    day.setTime(day.getTime() + DAY_MS + 2 * 60 * 60_000)
    day.setHours(0, 0, 0, 0)
  }
  return total
}

export function businessMinutesBetween(start: string, end: string | null): number | null {
  if (!end) return null
  return businessMinutesBetweenMs(new Date(start).getTime(), new Date(end).getTime())
}

/** "45 min", "3 h 20 min", "2 d háb. 4 h" (un día hábil = 9 h). */
export function formatWorkDuration(minutes: number): string {
  const rounded = Math.round(minutes)
  if (rounded < 60) return `${rounded} min`
  if (rounded < WORKDAY_MINUTES) {
    const hours = Math.floor(rounded / 60)
    const remainder = rounded % 60
    return remainder ? `${hours} h ${remainder} min` : `${hours} h`
  }
  const days = Math.floor(rounded / WORKDAY_MINUTES)
  const hours = Math.floor((rounded % WORKDAY_MINUTES) / 60)
  return hours ? `${days} d háb. ${hours} h` : `${days} d háb.`
}
