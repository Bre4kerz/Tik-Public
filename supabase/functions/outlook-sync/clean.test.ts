import { describe, expect, it } from 'vitest'
import { isExtractive, stripFixed, withoutQuotedThread } from './clean'

describe('stripFixed', () => {
  it('quita el aviso CAUTION, las imágenes cid y los mailto', () => {
    const raw = 'CAUTION: This email originated from outside of the organization. Do not click links or open attachments unless you recognize the sender and know the content is safe.\r\n\r\nHola,\r\n[cid:image001.png@01DC]\r\nE-mail: ana@cliente.com<mailto:ana@cliente.com>\r\n\r\n\r\n\r\nGracias'
    expect(stripFixed(raw)).toBe('Hola,\n\nE-mail: ana@cliente.com\n\nGracias')
  })
})

describe('withoutQuotedThread', () => {
  it('corta en el encabezado De:', () => {
    expect(withoutQuotedThread('Gracias\n\nDe: Felipe <f@x.com>\nEnviado el: hoy\nTexto viejo')).toBe('Gracias')
  })
  it('sin cita deja el texto igual', () => {
    expect(withoutQuotedThread('Solo esto')).toBe('Solo esto')
  })
})

describe('isExtractive', () => {
  const source = 'Hola Felipe,\n\nYa pudimos   entrar.\n\nSaludos,\nAna Pérez\nGerente de TI\nTel 555 123 4567'
  it('acepta un resultado que solo borró líneas', () => {
    expect(isExtractive('Hola Felipe,\n\nYa pudimos entrar.\n\nSaludos,\nAna Pérez', source)).toBe(true)
  })
  it('rechaza un resultado reescrito o inventado', () => {
    expect(isExtractive('Hola Felipe, ya pudimos entrar sin problema.', source)).toBe(false)
  })
  it('rechaza un resultado vacío', () => {
    expect(isExtractive('   ', source)).toBe(false)
  })
})
