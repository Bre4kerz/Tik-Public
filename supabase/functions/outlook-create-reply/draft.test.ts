import { describe, expect, it } from 'vitest'
import { replaceBetween } from './draft'

describe('replaceBetween', () => {
  it('reemplaza solo el texto del agente y respeta los signos $', () => {
    expect(replaceBetween('[A]viejo[Z] cita', '[A]', '[Z]', "[A]$$5 $& $'[Z]")).toBe("[A]$$5 $& $'[Z] cita")
  })
  it('sin marcadores regresa null', () => {
    expect(replaceBetween('solo cita', '[A]', '[Z]', 'x')).toBeNull()
  })
})
