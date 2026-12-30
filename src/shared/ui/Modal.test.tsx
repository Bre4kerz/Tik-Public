import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Modal } from './Modal'

function Harness({ onClose = () => {} }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" onClick={() => setOpen(true)}>Abrir</button>
    {open && (
      <Modal title="Diálogo de prueba" onClose={() => { onClose(); setOpen(false) }} footer={<button type="button">Aceptar</button>}>
        <input aria-label="Campo" />
      </Modal>
    )}
  </>
}

describe('Modal', () => {
  it('se cierra con Escape', () => {
    const onClose = vi.fn()
    render(<Harness onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }))
    expect(screen.getByRole('dialog', { name: 'Diálogo de prueba' })).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('atrapa Tab: desde el último control vuelve al primero', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }))
    const close = screen.getByRole('button', { name: 'Cerrar' })
    const accept = screen.getByRole('button', { name: 'Aceptar' })
    accept.focus()

    fireEvent.keyDown(document, { key: 'Tab' })

    expect(close).toHaveFocus()
  })

  it('al cerrar regresa el foco al botón que lo abrió', () => {
    render(<Harness />)
    const opener = screen.getByRole('button', { name: 'Abrir' })
    opener.focus()
    fireEvent.click(opener)

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(opener).toHaveFocus()
  })
})
