import { useCallback, useEffect, useMemo, useState } from 'react'
import { CalendarClock, CircleDot, Flame, TicketCheck } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../../../contexts/AuthContext'
import { fetchTickets, type ReferenceData } from '../api'
import { myTickets } from '../myTickets'
import type { TicketListItem } from '../types'
import { EmptyState, ErrorState, Kpi, PageHeader, Skeleton, errorMessage } from '../../../shared/ui'
import { useLiveRefresh, type LiveSource } from '../useLiveRefresh'
import { saveQueueNavigation } from '../queueNavigation'
import { fetchTicketAgeSettings } from '../../settings/api'
import { DEFAULT_TICKET_AGE_SETTINGS, type TicketAgeSettings } from '../../settings/ticketAge'
import { TicketCard } from '../components/TicketCard'
import { GlassSelect } from '../../../shared/ui/GlassSelect'

const LIVE_SOURCES: LiveSource[] = [{ table: 'support_tickets' }]
const CLOCK_MS = 60_000 // el semáforo por antigüedad avanza aunque no cambie nada

/**
 * Mis tickets: lo que tengo asignado y sigue en curso. Un supervisor puede
 * ver el de cualquier miembro (?miembro=<user_id>); un agente, solo el suyo.
 */
export function MyTicketsPage() {
  const { user, member } = useAuth()
  const isSupervisor = member?.role === 'supervisor'
  const [params, setParams] = useSearchParams()
  const [tickets, setTickets] = useState<TicketListItem[]>([])
  const [references, setReferences] = useState<ReferenceData>({ clients: [], contacts: [], members: [] })
  const [ageSettings, setAgeSettings] = useState<TicketAgeSettings>(DEFAULT_TICKET_AGE_SETTINGS)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => Date.now())

  // El parámetro solo cuenta para supervisores: un agente que lo escriba a mano ve lo suyo.
  const viewedUserId = (isSupervisor && params.get('miembro')) || user?.id || ''
  const viewingSelf = viewedUserId === user?.id
  const viewedMember = references.members.find(entry => entry.user_id === viewedUserId)
  const viewedName = viewedMember?.display_name || viewedMember?.email || 'Miembro'

  const load = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    if (!silent) { setLoading(true); setError('') }
    try {
      const [data, settings] = await Promise.all([fetchTickets(), fetchTicketAgeSettings()])
      setTickets(data.tickets)
      setReferences(data.references)
      setAgeSettings(settings)
      setNow(Date.now())
    } catch (caught) {
      if (!silent) setError(errorMessage(caught, 'No fue posible cargar tus tickets.'))
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- carga inicial de Supabase
    void load()
  }, [load])
  useLiveRefresh('my-tickets', LIVE_SOURCES, () => void load({ silent: true }))

  useEffect(() => {
    const clock = window.setInterval(() => setNow(Date.now()), CLOCK_MS)
    return () => window.clearInterval(clock)
  }, [])

  const mine = useMemo(() => myTickets(tickets, viewedUserId, ageSettings, now), [tickets, viewedUserId, ageSettings, now])

  // Anterior/siguiente del detalle recorre esta lista, igual que desde la cola.
  useEffect(() => {
    saveQueueNavigation({ entries: mine.map(ticket => ({ id: ticket.id, ticketNumber: ticket.ticket_number, subject: ticket.subject })), search: '' })
  }, [mine])

  const metrics = {
    total: mine.length,
    urgent: mine.filter(ticket => ticket.priority === 'urgent').length,
    waiting: mine.filter(ticket => ticket.status === 'waiting_customer').length,
    scheduled: mine.filter(ticket => ticket.status === 'scheduled').length,
  }

  const activeMembers = references.members.filter(entry => entry.is_active)

  return (
    <div className="space-y-4">
      <PageHeader
        title={viewingSelf ? 'Mis tickets' : `Tickets de ${viewedName}`}
        description={viewingSelf ? 'Lo que tienes asignado y sigue en curso, lo más urgente primero.' : 'Lo que tiene asignado y sigue en curso, lo más urgente primero.'}
        actions={isSupervisor && activeMembers.length > 0 && (
          <GlassSelect
            className="h-9 w-auto min-w-[200px] text-[13px]"
            label="Ver los tickets de"
            value={viewedUserId}
            onChange={value => setParams(value === user?.id ? {} : { miembro: value }, { replace: true })}
            options={activeMembers.map(entry => ({ value: entry.user_id, label: entry.user_id === user?.id ? 'Mis tickets' : entry.display_name || entry.email }))}
          />
        )}
      />

      <section aria-label="Resumen" className="panel grid grid-cols-2 gap-1 p-2 xl:grid-cols-4">
        <Kpi icon={CircleDot} label="En curso" value={metrics.total} />
        <Kpi icon={Flame} label="Urgentes" value={metrics.urgent} tone={metrics.urgent ? 'danger' : 'accent'} highlight />
        <Kpi icon={TicketCheck} label="Esperando cliente" value={metrics.waiting} />
        <Kpi icon={CalendarClock} label="Agendados" value={metrics.scheduled} />
      </section>

      <section className="panel overflow-hidden" aria-label={viewingSelf ? 'Mis tickets en curso' : `Tickets en curso de ${viewedName}`}>
        {loading
          ? <div className="grid gap-3 p-3 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 3 }, (_, index) => <Skeleton key={index} className="h-[196px]" />)}</div>
          : error ? <ErrorState message={error} retry={() => void load()} />
            : mine.length === 0
              ? <EmptyState
                title={viewingSelf ? 'No tienes tickets en curso' : `${viewedName} no tiene tickets en curso`}
                description="Cuando se asigne un ticket aparecerá aquí al momento."
              />
              : <div className="grid gap-3 p-3 sm:grid-cols-2 xl:grid-cols-3">
                {mine.map(ticket => <TicketCard key={ticket.id} ticket={ticket} now={now} ageSettings={ageSettings} showAssignedBy />)}
              </div>}
      </section>
    </div>
  )
}
