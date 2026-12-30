import { describe, expect, it } from 'vitest'
import { businessMinutesBetween, formatWorkDuration } from './businessHours'

const at = (value: string) => new Date(value).toISOString()

describe('business hours (lun-vie 8:30-17:30)', () => {
  it('counts only working time inside a day', () => {
    expect(businessMinutesBetween(at('2026-11-09T07:00:00'), at('2026-11-09T09:00:00'))).toBe(30)
    expect(businessMinutesBetween(at('2026-11-09T17:00:00'), at('2026-11-09T20:00:00'))).toBe(30)
    expect(businessMinutesBetween(at('2026-11-09T10:00:00'), at('2026-11-09T10:45:00'))).toBe(45)
  })

  it('skips nights and weekends', () => {
    // Viernes 17:00 -> lunes 9:00 = 30 min del viernes + 30 min del lunes.
    expect(businessMinutesBetween(at('2026-11-06T17:00:00'), at('2026-11-09T09:00:00'))).toBe(60)
    // Llegó el sábado, se atendió el lunes 8:45.
    expect(businessMinutesBetween(at('2026-11-07T11:00:00'), at('2026-11-09T08:45:00'))).toBe(15)
    // Lunes a lunes: 5 jornadas de 9 h.
    expect(businessMinutesBetween(at('2026-11-02T08:30:00'), at('2026-11-09T08:30:00'))).toBe(5 * 9 * 60)
  })

  it('handles missing or reversed ends', () => {
    expect(businessMinutesBetween(at('2026-11-09T10:00:00'), null)).toBeNull()
    expect(businessMinutesBetween(at('2026-11-09T10:00:00'), at('2026-11-09T09:00:00'))).toBe(0)
  })

  it('formats working days of 9 h', () => {
    expect(formatWorkDuration(45)).toBe('45 min')
    expect(formatWorkDuration(200)).toBe('3 h 20 min')
    expect(formatWorkDuration(9 * 60 + 120)).toBe('1 d háb. 2 h')
    expect(formatWorkDuration(27 * 60)).toBe('3 d háb.')
  })
})
