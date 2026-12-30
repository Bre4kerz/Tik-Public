import { describe, expect, it } from 'vitest'
import { buildMailto } from './manualOutlook'

describe('buildMailto', () => {
  it('codifica destinatario, asunto y cuerpo', () => {
    const result = buildMailto({
      to: 'cliente@example.com',
      subject: 'Re: [TIK-000123] Ayuda & soporte',
      body: 'Hola, ¿cómo estás?',
    })

    expect(result.bodyMustBeCopied).toBe(false)
    expect(result.url).toContain('mailto:cliente%40example.com')
    expect(result.url).toContain('Ayuda%20%26%20soporte')
    expect(result.url).toContain('%C2%BFc%C3%B3mo%20est%C3%A1s%3F')
  })

  it('agrega cc cuando viene en el draft', () => {
    const result = buildMailto({
      to: 'cliente@example.com',
      cc: 'copia1@example.com,copia2@example.com',
      subject: 'Seguimiento',
      body: 'Hola',
    })

    expect(result.url).toContain('cc=copia1%40example.com%2Ccopia2%40example.com')
  })

  it('no agrega cc cuando no viene o viene vacío', () => {
    const result = buildMailto({ to: 'cliente@example.com', cc: '  ', subject: 'Seguimiento', body: 'Hola' })

    expect(result.url).not.toContain('cc=')
  })

  it('omite el cuerpo de una URL larga para copiarlo por separado', () => {
    const result = buildMailto({
      to: 'cliente@example.com',
      subject: 'Seguimiento',
      body: 'Respuesta extensa '.repeat(200),
    })

    expect(result.bodyMustBeCopied).toBe(true)
    expect(result.url).not.toContain('body=')
  })
})
