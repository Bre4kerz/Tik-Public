import { describe, expect, it } from 'vitest'
import { computeAgentScore, finalizeAgentScore } from './agentScore'
import type { TicketMetric } from './calculations'

const now = new Date('2026-11-09T18:00:00Z')
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString()

function metric(overrides: Partial<TicketMetric>): TicketMetric {
  return {
    id: 't', ticket_number: 1, client_id: 'c', requester_contact_id: 'r', subject: 's', status: 'resolved', priority: 'normal',
    assignee_user_id: 'a', created_by_user_id: 'a', updated_by_user_id: 'a', created_at: ago(600), updated_at: ago(1), last_activity_at: ago(1),
    status_changed_at: ago(1), resolved_at: ago(60), closed_at: null, scheduled_for: null, area: 'servers', level: null, ai_recommendation: null, resolution_note: null,
    assigned_by_user_id: null, assigned_at: null, client: null, requester: null, assignee: null, assignedBy: null,
    firstResponseAt: ago(590), firstResponseMinutes: 10, firstResponseUserId: 'a', resolutionMinutes: 540, closeMinutes: null,
    slaResolutionMinutes: 540, slaOpenMinutes: null, reopened: false, ...overrides,
  }
}

describe('agent score', () => {
  it('weights each ticket by priority', () => {
    const tickets = [
      metric({ id: '1', priority: 'urgent', slaResolutionMinutes: 600 }), // resolución fuera de meta (4 h)
      metric({ id: '2', priority: 'low' }),
    ]
    const score = computeAgentScore(tickets, tickets, now)
    expect(score.completion.rate).toBe(100)
    expect(score.resolution).toMatchObject({ hits: 1, total: 2 })
    expect(score.resolution.rate).toBeCloseTo(1 / 5 * 100)
  })

  it('ignores waiting and scheduled tickets, and counts reopenings against quality', () => {
    const tickets = [
      metric({ id: '1', status: 'waiting_customer', slaResolutionMinutes: null, slaOpenMinutes: 5000 }),
      metric({ id: '2', reopened: true }),
    ]
    const score = computeAgentScore(tickets, [], now)
    expect(score.completion).toMatchObject({ hits: 1, total: 1 })
    expect(score.resolution.total).toBe(1)
    expect(score.quality).toMatchObject({ rate: 0, hits: 0, total: 1 })
  })

  it('does not penalize an unanswered ticket still within its target, and renormalizes missing parts', () => {
    const fresh = metric({ id: '1', status: 'open', priority: 'low', created_at: ago(30), firstResponseMinutes: null, firstResponseUserId: null, resolved_at: null, slaResolutionMinutes: null, slaOpenMinutes: 30 })
    const score = computeAgentScore([fresh], [], now)
    expect(score.response.rate).toBeNull()
    expect(score.resolution.rate).toBeNull()
    expect(score.quality.rate).toBeNull()
    expect(score.completion.rate).toBeNull()
    expect(score.score).toBeNull()
    expect(computeAgentScore([], [], now).score).toBeNull()
    // Atendió un ticket ajeno pero no tiene asignados: sin puntaje.
    expect(computeAgentScore([], [metric({})], now).score).toBeNull()
  })

  it('pulls few-ticket performance toward the team and adds load', () => {
    const one = computeAgentScore([metric({})], [metric({})], now)
    expect(one.performance).toBeCloseTo(100)
    // 1 ticket: 10% propio + 90% equipo (60) = 64; carga 25% -> 64*0.80 + 25*0.20.
    const final = finalizeAgentScore(one, 1, 25, 60)
    expect(final.confidence).toBeCloseTo(0.1)
    expect(final.adjustedPerformance).toBeCloseTo(64)
    expect(final.score).toBeCloseTo(64 * 0.80 + 25 * 0.20)
    // 10 o más tickets: cuenta completo el desempeño propio.
    expect(finalizeAgentScore(one, 12, 100, 60).score).toBeCloseTo(100)
    expect(finalizeAgentScore(one, 0, 0, 60).score).toBeNull()
  })
})
