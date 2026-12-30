import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ConfirmProvider } from '../../../shared/confirm'
import { DEFAULT_TICKET_AGE_SETTINGS } from '../../settings/ticketAge'
import type { TicketListItem } from '../types'
import { TicketQueuePage } from './TicketQueuePage'

const auth = vi.hoisted(() => ({ role: 'supervisor' as 'supervisor' | 'agent' }))
const api = vi.hoisted(() => ({
  fetchTickets: vi.fn(),
  fetchNeedsTriageIntake: vi.fn(),
  updateTicketsStatus: vi.fn(),
  dismissEmailIntake: vi.fn(),
  dismissEmailIntakes: vi.fn(),
  resolveEmailIntake: vi.fn(),
  fetchRecentActivity: vi.fn(),
}))

vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ member: { role: auth.role } }) }))
vi.mock('../api', () => api)
vi.mock('../../settings/api', () => ({ fetchTicketAgeSettings: () => Promise.resolve(DEFAULT_TICKET_AGE_SETTINGS) }))
// Sin canal de Realtime en pruebas.
vi.mock('../useLiveRefresh', () => ({ useLiveRefresh: () => {} }))

function ticket(id: string, number: number, overrides: Partial<TicketListItem> = {}): TicketListItem {
  const now = new Date().toISOString()
  return {
    id, ticket_number: number, client_id: 'c', requester_contact_id: 'r', subject: `Asunto ${number}`,
    status: 'open', priority: 'normal', assignee_user_id: null, created_by_user_id: null, updated_by_user_id: null,
    created_at: now, updated_at: now, last_activity_at: now, status_changed_at: now,
    resolved_at: null, closed_at: null, scheduled_for: null, ai_recommendation: null, resolution_note: null,
    client: null, requester: null, assignee: null, ...overrides,
  } as TicketListItem
}

function renderQueue() {
  render(<MemoryRouter initialEntries={['/tickets']}><ConfirmProvider><TicketQueuePage /></ConfirmProvider></MemoryRouter>)
}

const folio = (number: number) => `TIK-${String(number).padStart(6, '0')}`

beforeEach(() => {
  auth.role = 'supervisor'
  vi.clearAllMocks()
  api.fetchTickets.mockResolvedValue({ tickets: [ticket('a', 1), ticket('b', 2), ticket('c', 3)], references: { clients: [], contacts: [], members: [] } })
  api.fetchNeedsTriageIntake.mockResolvedValue([])
  api.updateTicketsStatus.mockResolvedValue(2)
  api.fetchRecentActivity.mockResolvedValue([])
})

describe('TicketQueuePage: cierre masivo', () => {
  it('un agente no ve casillas de selección', async () => {
    auth.role = 'agent'
    renderQueue()
    await screen.findByText('Asunto 1')

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('un supervisor selecciona, explica la solución y se cierran exactamente esos tickets', async () => {
    renderQueue()
    fireEvent.click(await screen.findByRole('checkbox', { name: `Seleccionar ${folio(1)}` }))
    fireEvent.click(screen.getByRole('checkbox', { name: `Seleccionar ${folio(3)}` }))
    expect(screen.getByText('2 seleccionados')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
    fireEvent.change(await screen.findByRole('textbox', { name: /¿Cómo se resolvieron\?/ }), { target: { value: '  Se depuró la cola de correo  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar 2' }))

    await waitFor(() => expect(api.updateTicketsStatus).toHaveBeenCalledWith(['a', 'c'], 'closed', 'Se depuró la cola de correo'))
    expect(await screen.findByText('Se cerraron 2 tickets.')).toBeInTheDocument()
  })

  it('sin explicación suficiente no se cierra nada', async () => {
    renderQueue()
    fireEvent.click(await screen.findByRole('checkbox', { name: `Seleccionar ${folio(1)}` }))
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
    fireEvent.change(await screen.findByRole('textbox', { name: /¿Cómo se resolvió\?/ }), { target: { value: 'listo' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar ticket' }))

    expect(await screen.findByText(/Escribe al menos 10 caracteres/)).toBeInTheDocument()
    expect(api.updateTicketsStatus).not.toHaveBeenCalled()
  })

  it('cancelar el diálogo no cambia nada', async () => {
    renderQueue()
    fireEvent.click(await screen.findByRole('checkbox', { name: `Seleccionar ${folio(2)}` }))
    fireEvent.click(screen.getByRole('button', { name: 'Marcar resueltos' }))

    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(api.updateTicketsStatus).not.toHaveBeenCalled()
  })

  it('cambiar un filtro limpia la selección', async () => {
    renderQueue()
    fireEvent.click(await screen.findByRole('checkbox', { name: `Seleccionar ${folio(1)}` }))
    expect(screen.getByText('1 seleccionado')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Prioridad' }))
    fireEvent.click(screen.getByRole('option', { name: 'Normal' }))

    expect(screen.queryByText('1 seleccionado')).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: `Seleccionar ${folio(1)}` })).not.toBeChecked()
  })

  it('los tickets cerrados no se pueden seleccionar', async () => {
    api.fetchTickets.mockResolvedValue({ tickets: [ticket('a', 1), ticket('z', 9, { status: 'closed' })], references: { clients: [], contacts: [], members: [] } })
    renderQueue()
    await screen.findByRole('checkbox', { name: `Seleccionar ${folio(1)}` })

    expect(screen.queryByRole('checkbox', { name: `Seleccionar ${folio(9)}` })).not.toBeInTheDocument()
  })
})
