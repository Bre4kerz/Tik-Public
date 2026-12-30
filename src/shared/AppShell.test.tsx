import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AppShell } from './AppShell'

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ member: { role: 'agent', display_name: 'Ana', email: 'ana@empresa.com' }, signOut: vi.fn() }),
}))

function renderShell() {
  render(
    <MemoryRouter initialEntries={['/tickets']}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/tickets" element={<input aria-label="Campo de la página" />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
  return screen.getByRole('textbox', { name: 'Buscar tickets' })
}

describe('AppShell: atajo de búsqueda', () => {
  it('la tecla S enfoca la búsqueda', () => {
    const search = renderShell()

    fireEvent.keyDown(document.body, { key: 's' })

    expect(search).toHaveFocus()
  })

  it('no se dispara mientras se escribe en otro campo', () => {
    const search = renderShell()
    const field = screen.getByRole('textbox', { name: 'Campo de la página' })
    field.focus()

    fireEvent.keyDown(field, { key: 's' })

    expect(field).toHaveFocus()
    expect(search).not.toHaveFocus()
  })

  it('no se dispara con un diálogo modal abierto', () => {
    const search = renderShell()
    const dialog = document.createElement('div')
    dialog.setAttribute('aria-modal', 'true')
    document.body.appendChild(dialog)

    fireEvent.keyDown(document.body, { key: 's' })

    expect(search).not.toHaveFocus()
    dialog.remove()
  })

  it('un agente no ve la sección de Administración', () => {
    renderShell()
    expect(screen.queryByRole('link', { name: 'Accesos' })).not.toBeInTheDocument()
  })
})
