import { describe, expect, it } from 'vitest'
import { splitQuotedReply } from './quotedReply'

describe('splitQuotedReply', () => {
  it('regresa el cuerpo completo tal cual si no hay cita', () => {
    const result = splitQuotedReply('Hola, todo bien por aquí, gracias.')
    expect(result.latest).toBe('Hola, todo bien por aquí, gracias.')
    expect(result.quoted).toBeNull()
  })

  it('corta en el encabezado "From:" de Outlook en inglés', () => {
    const body = 'Gracias por la info.\n\n\nFrom: Alguien <a@b.com>\nSent: Monday\nTo: Otro <o@b.com>\nSubject: Re: Cosa\n\nTexto original citado.'
    const result = splitQuotedReply(body)
    expect(result.latest).toBe('Gracias por la info.')
    expect(result.quoted).toContain('From: Alguien')
    expect(result.quoted).toContain('Texto original citado.')
  })

  it('corta en el encabezado "De:" de Outlook en español', () => {
    const body = 'Muchas gracias.\n\nDe: Alguien <a@b.com>\nEnviado: lunes\nPara: Otro <o@b.com>\nAsunto: RE: Cosa\n\nHola de nuevo,\nMás texto.'
    const result = splitQuotedReply(body)
    expect(result.latest).toBe('Muchas gracias.')
    expect(result.quoted).toContain('De: Alguien')
  })

  it('corta en el separador de líneas de Outlook cuando precede al encabezado', () => {
    const body = 'Saludos\n\n________________________________\nDe: Alguien <a@b.com>\nAsunto: RE: Cosa\n\nCita anterior.'
    const result = splitQuotedReply(body)
    expect(result.latest).toBe('Saludos')
    expect(result.quoted?.startsWith('________________________________')).toBe(true)
  })

  it('corta en el estilo de atribución de Gmail', () => {
    const body = 'Entendido, gracias.\n\nEl lun, 14 de sep de 2026, Juan Pérez <juan@example.com> escribió:\n\n> Texto citado anterior'
    const result = splitQuotedReply(body)
    expect(result.latest).toBe('Entendido, gracias.')
    expect(result.quoted).toContain('escribió:')
  })

  it('no parte el mensaje si no queda texto nuevo antes de la cita (reenvío sin comentario)', () => {
    const body = 'From: Alguien <a@b.com>\nSubject: Re: Cosa\n\nTodo el cuerpo es la cita.'
    const result = splitQuotedReply(body)
    expect(result.latest).toBe(body)
    expect(result.quoted).toBeNull()
  })
})
