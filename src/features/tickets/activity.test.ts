import { describe, expect, it } from 'vitest'
import { activityNote, activitySentence, groupActivity } from './activity'
import type { ActivityItem } from './types'

let nextId = 100
function item(overrides: Partial<ActivityItem> = {}): ActivityItem {
  nextId -= 1
  return {
    id: nextId, kind: 'closed', ticket_id: `t${nextId}`, ticket_number: 74, subject: 'Correo caído',
    client_name: 'Cliente X', actor_name: 'Ana', resolution_note: null, created_at: '2026-10-19T15:00:00Z',
    ...overrides,
  }
}
const text = (segments: { text: string }[]) => segments.map(segment => segment.text).join('')

describe('activitySentence', () => {
  it('un cierre con autor y cliente', () => {
    const [entry] = groupActivity([item()])
    expect(text(activitySentence(entry))).toBe('Ana cerró TIK-000074 de Cliente X')
  })

  it('un ticket nuevo que llegó por correo (sin autor)', () => {
    const [entry] = groupActivity([item({ kind: 'created', actor_name: null, ticket_number: 80, client_name: 'Cliente Y' })])
    expect(text(activitySentence(entry))).toBe('Nuevo ticket TIK-000080 de Cliente Y')
  })

  it('sin cliente no inventa uno', () => {
    const [entry] = groupActivity([item({ kind: 'resolved', client_name: null })])
    expect(text(activitySentence(entry))).toBe('Ana resolvió TIK-000074')
  })
})

describe('groupActivity', () => {
  it('junta un cierre masivo de la misma persona en una sola frase', () => {
    const entries = groupActivity([
      item({ created_at: '2026-10-19T15:00:30Z' }),
      item({ created_at: '2026-10-19T15:00:20Z' }),
      item({ created_at: '2026-10-19T15:00:10Z' }),
    ])
    expect(entries).toHaveLength(1)
    expect(text(activitySentence(entries[0]))).toBe('Ana cerró 3 tickets')
    expect(activityNote(entries[0])).toBeNull()
  })

  it('no junta personas, tipos distintos ni eventos alejados', () => {
    const entries = groupActivity([
      item({ created_at: '2026-10-19T15:10:00Z' }),
      item({ actor_name: 'Luis', created_at: '2026-10-19T15:09:00Z' }),
      item({ actor_name: 'Luis', kind: 'resolved', created_at: '2026-10-19T15:08:00Z' }),
      item({ actor_name: 'Luis', kind: 'resolved', created_at: '2026-10-19T15:00:00Z' }),
    ])
    expect(entries).toHaveLength(4)
  })

  it('varios correos nuevos seguidos', () => {
    const entries = groupActivity([item({ kind: 'created', actor_name: null }), item({ kind: 'created', actor_name: null })])
    expect(text(activitySentence(entries[0]))).toBe('Llegaron 2 tickets nuevos')
  })
})

describe('activityNote', () => {
  it('recorta la explicación larga y aplana saltos de línea', () => {
    const [entry] = groupActivity([item({ resolution_note: `Se reinició\nel servicio. ${'x'.repeat(200)}` })])
    const note = activityNote(entry, 40)
    expect(note).toHaveLength(40)
    expect(note?.startsWith('Se reinició el servicio.')).toBe(true)
    expect(note?.endsWith('…')).toBe(true)
  })
})
