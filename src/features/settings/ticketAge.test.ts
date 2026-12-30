import { describe, expect, it } from 'vitest'
import { DEFAULT_TICKET_AGE_SETTINGS, formatTicketAge, ticketAgeLevel, validateTicketAgeSettings } from './ticketAge'

// Lunes 17:00 hora local; los tiempos cortos caen dentro del horario de atención del mismo día.
const now = new Date('2026-08-24T17:00:00').getTime()
const createdMinutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString()

describe('ticket age colors', () => {
  it('uses the configured boundaries for active tickets', () => {
    expect(ticketAgeLevel(createdMinutesAgo(29), 'open', DEFAULT_TICKET_AGE_SETTINGS, now)).toBe('fresh')
    expect(ticketAgeLevel(createdMinutesAgo(30), 'open', DEFAULT_TICKET_AGE_SETTINGS, now)).toBeNull()
    expect(ticketAgeLevel(createdMinutesAgo(120), 'in_progress', DEFAULT_TICKET_AGE_SETTINGS, now)).toBe('warning')
    expect(ticketAgeLevel(createdMinutesAgo(300), 'in_progress', DEFAULT_TICKET_AGE_SETTINGS, now)).toBe('danger')
    // Jueves 8:30 -> lunes 17:00 = 9 h + 9 h + 8.5 h hábiles (1590 min).
    expect(ticketAgeLevel(new Date('2026-08-20T08:30:00').toISOString(), 'open', DEFAULT_TICKET_AGE_SETTINGS, now)).toBe('critical')
  })

  it('does not count nights or weekends', () => {
    // Viernes 17:00 -> lunes 9:00: 64 h corridas, pero solo 60 min hábiles.
    const mondayNine = new Date('2026-08-24T09:00:00').getTime()
    expect(ticketAgeLevel(new Date('2026-08-21T17:00:00').toISOString(), 'open', DEFAULT_TICKET_AGE_SETTINGS, mondayNine)).toBeNull()
  })

  it('freezes the color while waiting for the customer', () => {
    expect(ticketAgeLevel(createdMinutesAgo(300), 'waiting_customer', DEFAULT_TICKET_AGE_SETTINGS, now)).toBeNull()
    expect(ticketAgeLevel(new Date('2026-08-20T08:30:00').toISOString(), 'waiting_customer', DEFAULT_TICKET_AGE_SETTINGS, now)).toBeNull()
  })

  it('keeps completed tickets neutral', () => {
    expect(ticketAgeLevel(createdMinutesAgo(2000), 'resolved', DEFAULT_TICKET_AGE_SETTINGS, now)).toBeNull()
    expect(ticketAgeLevel(createdMinutesAgo(2000), 'closed', DEFAULT_TICKET_AGE_SETTINGS, now)).toBeNull()
  })

  it('validates order and formats durations', () => {
    expect(validateTicketAgeSettings(DEFAULT_TICKET_AGE_SETTINGS)).toBeNull()
    expect(validateTicketAgeSettings({ ...DEFAULT_TICKET_AGE_SETTINGS, danger_from_minutes: 60 })).toMatch(/orden/)
    expect(formatTicketAge(29)).toBe('29 min')
    expect(formatTicketAge(125)).toBe('2 h 5 min')
    expect(formatTicketAge(1500)).toBe('2 d háb. 7 h')
  })
})
