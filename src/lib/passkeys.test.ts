import { describe, expect, it } from 'vitest'
import { passkeyErrorMessage } from './passkeys'

describe('mensajes de error de passkey', () => {
  it('no muestra nada cuando la persona cierra el aviso del navegador', () => {
    expect(passkeyErrorMessage(Object.assign(new Error('The operation either timed out or was not allowed.'), { name: 'NotAllowedError' }))).toBe('')
  })

  it('explica los códigos de Supabase', () => {
    expect(passkeyErrorMessage({ code: 'passkey_disabled' })).toMatch(/no están activadas/)
    expect(passkeyErrorMessage({ code: 'webauthn_credential_exists' })).toMatch(/ya tiene una passkey/)
  })

  it('explica por qué falla fuera de example.com', () => {
    expect(passkeyErrorMessage(Object.assign(new Error('The RP ID "example.com" is invalid for this domain'), { name: 'SecurityError' })))
      .toMatch(/solo funcionan en el dominio configurado/)
  })

  it('usa el mensaje original como respaldo', () => {
    expect(passkeyErrorMessage(new Error('Sin red'))).toBe('Sin red')
  })
})
