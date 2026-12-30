import { describe, expect, it } from 'vitest'
import { findNeighbors, type QueueNavigation } from './queueNavigation'

const navigation: QueueNavigation = {
  search: 'status=active',
  entries: [
    { id: 'a', ticketNumber: 10, subject: 'Primero' },
    { id: 'b', ticketNumber: 11, subject: 'En medio' },
    { id: 'c', ticketNumber: 12, subject: 'Último' },
  ],
}

describe('findNeighbors', () => {
  it('regresa anterior y siguiente para un ticket en medio de la lista', () => {
    const result = findNeighbors(navigation, 'b')
    expect(result).toMatchObject({ position: 2, total: 3 })
    expect(result?.previous?.id).toBe('a')
    expect(result?.next?.id).toBe('c')
  })

  it('no tiene anterior en el primero ni siguiente en el último', () => {
    expect(findNeighbors(navigation, 'a')?.previous).toBeNull()
    expect(findNeighbors(navigation, 'c')?.next).toBeNull()
  })

  it('regresa null si el ticket no está en la lista (link directo)', () => {
    expect(findNeighbors(navigation, 'zzz')).toBeNull()
  })

  it('regresa null si no hay lista guardada', () => {
    expect(findNeighbors(null, 'a')).toBeNull()
  })
})
