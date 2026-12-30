import { describe, expect, it } from 'vitest'
import { buildBatch, catchUpSince, isDataError } from './batch'

const at = (id: string, time: string) => ({ internetMessageId: id, receivedDateTime: `2026-12-01T${time}:00Z` })

describe('buildBatch', () => {
  it('ordena del más viejo al más nuevo', () => {
    const batch = buildBatch([at('respuesta', '10:05'), at('original', '10:00')], [at('equipo', '10:02')])
    expect(batch.map(entry => entry.message.internetMessageId)).toEqual(['original', 'equipo', 'respuesta'])
  })
  it('entre copias gana la de la Bandeja, aunque la otra sea anterior', () => {
    const batch = buildBatch([at('mismo', '10:01')], [at('mismo', '10:00')])
    expect(batch).toHaveLength(1)
    expect(batch[0].fromInbox).toBe(true)
  })
})

describe('catchUpSince', () => {
  const now = Date.parse('2026-12-10T12:00:00Z')
  it('sin sincronización previa no pide ponerse al día', () => {
    expect(catchUpSince(null, now)).toBeNull()
  })
  it('deja una hora de margen', () => {
    expect(catchUpSince('2026-12-10T11:55:00Z', now)).toBe('2026-12-10T10:55:00.000Z')
  })
  it('no retrocede más de 7 días', () => {
    expect(catchUpSince('2026-11-01T00:00:00Z', now)).toBe('2026-12-03T12:00:00.000Z')
  })
})

describe('isDataError', () => {
  it('distingue un correo rechazado de una falla pasajera', () => {
    expect(isDataError({ code: '22023' })).toBe(true)
    expect(isDataError({ code: '57014' })).toBe(false)
    expect(isDataError({ code: '' })).toBe(false)
  })
})
