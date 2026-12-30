/*
  Puntaje de agente (0-100) para Indicadores.

  Junta cinco componentes. Los cuatro de desempeño se ponderan por la prioridad del
  ticket (urgente 4, alta 3, normal 2, baja 1):

  - Terminados (30%): puntos de tickets resueltos/cerrados entre puntos asignados.
    Agendado y Esperando cliente no cuentan (esa espera no depende del agente), y
    un ticket abierto todavía dentro de su meta de resolución tampoco: aún está a tiempo.
  - Primera atención a tiempo (20%): atendidos dentro de la meta de su prioridad
    (respuesta al cliente, nota interna o cambio a En progreso hecho por una persona).
    Un ticket activo sin atender que ya pasó su meta cuenta como fallo; si aún
    está dentro de la meta, todavía no cuenta.
  - Resolución a tiempo (20%): resueltos dentro de la meta de su prioridad, sin
    contar el tiempo en Agendado ni Esperando cliente. Un ticket abierto que ya
    pasó su meta cuenta como fallo.
  - Calidad (10%): tickets terminados que no se reabrieron.

  Si un componente de desempeño no tiene datos, su peso se reparte entre los demás.

  Con pocos tickets el desempeño se acerca al promedio del equipo (confianza = tickets
  asignados / 10, máximo 1), para que nadie llegue a 100 con un solo ticket bien atendido.

  - Carga (20%): puntos de prioridad asignados (urgente 4 ... baja 1) contra el agente
    con más carga del periodo, que saca 100. Premia atender más y más urgente.
  Las metas viven aquí mientras se validan; después pasarán a Configuración.
  Los tiempos y las metas son en horario de atención (lun-vie 8:30-17:30, ver businessHours.ts).
*/
import { ACTIVE_TICKET_STATUSES, type TicketPriority, type TicketStatus } from '../tickets/types'
import type { TicketMetric } from './calculations'
import { businessMinutesBetween, WORKDAY_MINUTES } from '../../shared/businessHours'

export const PRIORITY_WEIGHTS: Record<TicketPriority, number> = { urgent: 4, high: 3, normal: 2, low: 1 }

export const PRIORITY_TARGETS: Record<TicketPriority, { responseMinutes: number; resolutionMinutes: number }> = {
  urgent: { responseMinutes: 15, resolutionMinutes: 4 * 60 },
  high: { responseMinutes: 60, resolutionMinutes: 8 * 60 },
  normal: { responseMinutes: 4 * 60, resolutionMinutes: WORKDAY_MINUTES },
  low: { responseMinutes: 8 * 60, resolutionMinutes: 3 * WORKDAY_MINUTES },
}

/** Peso de la carga en el puntaje final; el desempeño se lleva el resto (80%). */
export const LOAD_WEIGHT = 0.20
/** Tickets asignados a partir de los cuales el desempeño propio cuenta completo. */
export const FULL_CONFIDENCE_TICKETS = 10

export type ScoreComponentKey = 'completion' | 'response' | 'resolution' | 'quality'

export const SCORE_COMPONENTS: { key: ScoreComponentKey; label: string; weight: number; help: string }[] = [
  { key: 'completion', label: 'Terminados', weight: 0.30, help: 'Tickets resueltos o cerrados, ponderados por prioridad. No cuentan Agendado, Esperando cliente ni los abiertos que aún están dentro de su meta.' },
  { key: 'response', label: 'Atención a tiempo', weight: 0.20, help: 'Primera atención (respuesta al cliente, nota interna o cambio a En progreso) dentro de la meta de su prioridad.' },
  { key: 'resolution', label: 'Resolución a tiempo', weight: 0.20, help: 'Resueltos dentro de la meta de su prioridad, sin contar Agendado ni Esperando cliente.' },
  { key: 'quality', label: 'Sin reaperturas', weight: 0.10, help: 'Tickets terminados que no se volvieron a abrir.' },
]

export type ScoreComponent = {
  /** 0-100 ponderado por prioridad; null si no hay tickets que evaluar. */
  rate: number | null
  /** Conteo simple (sin ponderar) para mostrar "12 de 15". */
  hits: number
  total: number
}

export type AgentScore = {
  /** Puntaje final 0-100: desempeño ajustado (80%) + carga (20%). */
  score: number | null
  /** Desempeño propio (los cuatro componentes), sin ajustar. */
  performance: number | null
  /** 0-1: cuánto del desempeño propio se usa; el resto viene del promedio del equipo. */
  confidence: number
  /** Desempeño ya ajustado por confianza. */
  adjustedPerformance: number | null
  load: { rate: number | null; points: number }
} & Record<ScoreComponentKey, ScoreComponent>

const COMPLETED: TicketStatus[] = ['resolved', 'closed']
const PAUSED: TicketStatus[] = ['scheduled', 'waiting_customer']

function component(entries: Array<{ priority: TicketPriority; hit: boolean }>): ScoreComponent {
  let earned = 0
  let possible = 0
  entries.forEach(entry => {
    const weight = PRIORITY_WEIGHTS[entry.priority]
    possible += weight
    if (entry.hit) earned += weight
  })
  return { rate: possible ? earned / possible * 100 : null, hits: entries.filter(entry => entry.hit).length, total: entries.length }
}

/** Abierto (sin contar pausas) más allá de la meta de resolución de su prioridad. */
function isOverdue(ticket: TicketMetric): boolean {
  return ticket.slaOpenMinutes !== null && ticket.slaOpenMinutes > PRIORITY_TARGETS[ticket.priority].resolutionMinutes
}

/**
 * @param owned tickets asignados al agente (o al equipo) creados en el periodo
 * @param responded tickets cuya primera atención hizo el agente (o el equipo)
 */
export function loadPoints(owned: TicketMetric[]): number {
  return owned.reduce((sum, ticket) => sum + PRIORITY_WEIGHTS[ticket.priority], 0)
}

/** Solo desempeño; la carga y la confianza se aplican con finalizeAgentScore. */
export function computeAgentScore(owned: TicketMetric[], responded: TicketMetric[], now: Date): AgentScore {
  const completion = component(owned
    .filter(ticket => !PAUSED.includes(ticket.status) && (COMPLETED.includes(ticket.status) || isOverdue(ticket)))
    .map(ticket => ({ priority: ticket.priority, hit: COMPLETED.includes(ticket.status) })))

  const response = component([
    ...responded
      .filter(ticket => ticket.firstResponseMinutes !== null)
      .map(ticket => ({ priority: ticket.priority, hit: (ticket.firstResponseMinutes ?? Infinity) <= PRIORITY_TARGETS[ticket.priority].responseMinutes })),
    ...owned
      .filter(ticket => ticket.firstResponseMinutes === null && ACTIVE_TICKET_STATUSES.includes(ticket.status)
        && (businessMinutesBetween(ticket.created_at, now.toISOString()) ?? 0) > PRIORITY_TARGETS[ticket.priority].responseMinutes)
      .map(ticket => ({ priority: ticket.priority, hit: false })),
  ])

  const resolution = component([
    ...owned
      .filter(ticket => ticket.slaResolutionMinutes !== null)
      .map(ticket => ({ priority: ticket.priority, hit: (ticket.slaResolutionMinutes ?? Infinity) <= PRIORITY_TARGETS[ticket.priority].resolutionMinutes })),
    ...owned
      .filter(ticket => !PAUSED.includes(ticket.status) && isOverdue(ticket))
      .map(ticket => ({ priority: ticket.priority, hit: false })),
  ])

  const quality = component(owned
    .filter(ticket => COMPLETED.includes(ticket.status) || ticket.reopened)
    .map(ticket => ({ priority: ticket.priority, hit: !ticket.reopened })))

  const parts = { completion, response, resolution, quality }
  const available = SCORE_COMPONENTS.filter(({ key }) => parts[key].rate !== null)
  const weightSum = available.reduce((sum, { weight }) => sum + weight, 0)
  // Sin tickets asignados no hay puntaje: una sola atención en un ticket ajeno daría 100.
  const performance = owned.length && weightSum ? available.reduce((sum, { key, weight }) => sum + (parts[key].rate ?? 0) * weight, 0) / weightSum : null
  return { score: performance, performance, confidence: 1, adjustedPerformance: performance, load: { rate: null, points: loadPoints(owned) }, ...parts }
}

/**
 * Aplica la confianza por volumen y la carga.
 * @param loadRate 0-100: puntos de carga contra el agente con más carga
 * @param teamPerformance desempeño del equipo, hacia donde se acerca quien tiene pocos tickets
 */
export function finalizeAgentScore(base: AgentScore, ticketCount: number, loadRate: number | null, teamPerformance: number | null): AgentScore {
  const confidence = Math.min(1, ticketCount / FULL_CONFIDENCE_TICKETS)
  const adjustedPerformance = base.performance === null ? null
    : teamPerformance === null ? base.performance
      : confidence * base.performance + (1 - confidence) * teamPerformance
  const score = !ticketCount || adjustedPerformance === null ? null
    : adjustedPerformance * (1 - LOAD_WEIGHT) + (loadRate ?? 0) * LOAD_WEIGHT
  return { ...base, confidence, adjustedPerformance, score, load: { ...base.load, rate: loadRate } }
}
