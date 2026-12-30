import { useEffect } from 'react'
import { describe, expect, it } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { ConfirmProvider, useConfirm, type ConfirmOptions } from './confirm'

let confirmFn: ((options: ConfirmOptions) => Promise<boolean>) | null = null

function Capture() {
  const confirm = useConfirm()
  useEffect(() => { confirmFn = confirm }, [confirm])
  return null
}

function open(options: ConfirmOptions) {
  render(<ConfirmProvider><Capture /></ConfirmProvider>)
  let result!: Promise<boolean>
  act(() => { result = confirmFn!(options) })
  return result
}

describe('useConfirm', () => {
  it('en tono danger enfoca Cancelar, para que un Enter distraído no confirme', () => {
    void open({ title: '¿Borrar?', confirmLabel: 'Borrar', tone: 'danger' })

    expect(screen.getByRole('alertdialog', { name: '¿Borrar?' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancelar' })).toHaveFocus()
  })

  it('resuelve true al confirmar', async () => {
    const result = open({ title: '¿Seguir?', confirmLabel: 'Seguir' })

    fireEvent.click(screen.getByRole('button', { name: 'Seguir' }))

    await expect(result).resolves.toBe(true)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('resuelve false al cancelar con Escape', async () => {
    const result = open({ title: '¿Seguir?', confirmLabel: 'Seguir' })

    fireEvent.keyDown(document, { key: 'Escape' })

    await expect(result).resolves.toBe(false)
  })
})
