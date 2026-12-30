import { describe, expect, it } from 'vitest'
import { areaFor, recipientArea } from './area'

const addresses = new Map([['helpdesk@example.com', 'helpdesk'], ['servers@example.com', 'servers']] as const)

describe('areaFor', () => {
  it('usa el nivel cuando la IA está segura', () => {
    expect(areaFor({ level: 1, level_confidence: 0.9 }, 'servers', 0.7)).toBe('helpdesk')
    expect(areaFor({ level: 2, level_confidence: 0.9 }, 'helpdesk', 0.7)).toBe('servers')
    expect(areaFor({ level: 3, level_confidence: 0.7 }, 'helpdesk', 0.7)).toBe('servers')
  })

  it('desempata con el buzón cuando no está segura o no hay clasificación', () => {
    expect(areaFor({ level: 1, level_confidence: 0.4 }, 'servers', 0.7)).toBe('servers')
    expect(areaFor(null, 'helpdesk', 0.7)).toBe('helpdesk')
    expect(areaFor(null, null, 0.7)).toBe('servers')
  })
})

describe('recipientArea', () => {
  it('toma la primera dirección conocida, sin importar mayúsculas', () => {
    expect(recipientArea([{ emailAddress: { address: 'otro@example.com' } }, { emailAddress: { address: 'HelpDesk@example.com' } }], new Map(addresses))).toBe('helpdesk')
    expect(recipientArea([{ emailAddress: {} }], new Map(addresses))).toBeNull()
  })
})
