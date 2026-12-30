import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react'
import { AlertTriangle, CalendarClock, CheckCircle2, CircleDot, CircleSlash, Flame, Mail, MonitorPlay, Search, TicketCheck, Trash2, Users, X } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../../../contexts/AuthContext'
import { dismissEmailIntake, dismissEmailIntakes, fetchNeedsTriageIntake, fetchTickets, resolveEmailIntake, updateTicketsStatus } from '../api'
import type { ReferenceData } from '../api'
import { ACTIVE_TICKET_STATUSES, ticketFolio, type EmailIntakeItem, type TicketListItem, type TicketPriority } from '../types'
import { Alert, EmptyState, ErrorState, Field, Kpi, Modal, PageHeader, relativeDate, Skeleton, errorMessage } from '../../../shared/ui'
import { useConfirm } from '../../../shared/confirm'
import { useLiveRefresh, type LiveSource } from '../useLiveRefresh'
import { saveQueueNavigation } from '../queueNavigation'
import { fetchTicketAgeSettings } from '../../settings/api'
import { DEFAULT_TICKET_AGE_SETTINGS, type TicketAgeSettings } from '../../settings/ticketAge'
import { clientOptions, memberOptions, priorityOptions, statusOptions } from '../components/options'
import { TicketCard } from '../components/TicketCard'
import { ResolutionNoteModal } from '../components/ResolutionNoteModal'
import { ActivityTicker } from '../components/ActivityTicker'
import { GlassSelect } from '../../../shared/ui/GlassSelect'
import { StarButton } from '../../../shared/ui/StarButton'

const CATEGORY_LABELS: Record<string, string> = {
  incidente: 'Incidente',
  consulta_general: 'Consulta general',
  comercial: 'Comercial',
  otro: 'Otro',
}

function TriageResolveModal({
  item, clients, members, onClose, onResolved, onDismissed,
}: {
  item: EmailIntakeItem
  clients: ReferenceData['clients']
  members: ReferenceData['members']
  onClose: () => void
  onResolved: (ticketId: string) => void
  onDismissed: () => void
}) {
  const formId = useId()
  const belongsToExistingTicket = Boolean(item.ticket_id)
  const [clientQuery, setClientQuery] = useState('')
  const [clientId, setClientId] = useState('')
  const [contactName, setContactName] = useState(item.sender_name ?? '')
  const [contactEmail, setContactEmail] = useState(item.sender_email ?? '')
  const [priority, setPriority] = useState<TicketPriority>(item.suggested_priority ?? 'normal')
  const [assigneeUserId, setAssigneeUserId] = useState('')
  const [busy, setBusy] = useState(false)
  const [dismissing, setDismissing] = useState(false)
  const [error, setError] = useState('')
  const [bodyExpanded, setBodyExpanded] = useState(false)
  const body = item.body ?? ''
  const bodyIsLong = body.length > 320 || body.split('\n').length > 6
  const confirm = useConfirm()

  const dismiss = async () => {
    if (!(await confirm({
      title: '¿Descartar este correo?',
      message: 'No se creará ningún ticket y desaparecerá de la bandeja de pendientes.',
      confirmLabel: 'Descartar',
      tone: 'danger',
    }))) return
    setDismissing(true); setError('')
    try {
      await dismissEmailIntake(item.id)
      onDismissed()
    } catch (caught) {
      setError(errorMessage(caught, 'No fue posible descartar el correo.'))
      setDismissing(false)
    }
  }

  const selectClientByName = (name: string) => {
    setClientQuery(name)
    const match = clients.find(client => client.name.toLowerCase() === name.trim().toLowerCase())
    setClientId(match?.id ?? '')
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!contactEmail.trim()) { setError('Captura el correo del contacto.'); return }
    if (!belongsToExistingTicket && !clientId) { setError('Selecciona un cliente válido de la lista.'); return }
    setBusy(true); setError('')
    try {
      const created = await resolveEmailIntake(
        item.id,
        belongsToExistingTicket ? null : clientId,
        priority,
        assigneeUserId || null,
        contactName,
        contactEmail,
      )
      onResolved(created.ticket_id)
    } catch (caught) {
      setError(errorMessage(caught, 'No fue posible resolver el correo.'))
      setBusy(false)
    }
  }

  return (
    <Modal
      size="lg"
      closeOnBackdrop={false}
      onClose={onClose}
      icon={<Mail size={18} className="text-warn" />}
      title={belongsToExistingTicket ? 'Enlazar al ticket existente' : 'Asignar cliente'}
      subtitle={belongsToExistingTicket
        ? <>Este correo ya pertenece a <strong className="font-medium text-fg">{ticketFolio(item.ticket!.ticket_number)}</strong>, pero el remitente no es un contacto conocido de ese cliente. Confirma o corrige quién es el contacto real antes de agregarlo.</>
        : 'Este correo no se reconoció como un contacto existente. Elige a qué cliente pertenece para crear el ticket.'}
      footer={<>
        <button type="button" className="btn btn-ghost mr-auto text-danger hover:text-danger" disabled={busy || dismissing} onClick={() => void dismiss()}>
          <Trash2 size={14} /> {dismissing ? 'Descartando…' : 'Descartar correo'}
        </button>
        <button type="button" className="btn" disabled={dismissing} onClick={onClose}>Cancelar</button>
        <button type="submit" form={formId} className="btn btn-primary" disabled={busy || dismissing || (!belongsToExistingTicket && !clientId)}>
          {busy ? 'Guardando…' : belongsToExistingTicket ? 'Agregar al ticket' : 'Crear ticket'}
        </button>
      </>}
    >
      <form id={formId} className="space-y-4" onSubmit={submit}>
        <dl className="space-y-2 rounded-control border border-line bg-bg/40 p-3 text-[13px]">
          <div><dt className="text-xs text-muted">Remitente</dt><dd className="text-fg [overflow-wrap:anywhere]">{item.sender_name} &lt;{item.sender_email}&gt;</dd></div>
          <div><dt className="text-xs text-muted">Asunto</dt><dd className="text-fg">{item.subject}</dd></div>
          <div>
            <dt className="text-xs text-muted">Mensaje</dt>
            <dd>
              <p className={`whitespace-pre-wrap text-fg/90 ${bodyIsLong && !bodyExpanded ? 'line-clamp-6' : ''}`}>{body}</p>
              {bodyIsLong && <button type="button" className="mt-1 text-xs font-medium text-accent hover:underline" onClick={() => setBodyExpanded(value => !value)}>{bodyExpanded ? 'Mostrar menos' : 'Mostrar más'}</button>}
            </dd>
          </div>
          {item.classification_reasoning && <div><dt className="text-xs text-muted">Por qué necesita revisión</dt><dd className="text-fg/90">{item.classification_reasoning}</dd></div>}
        </dl>
        <div className="grid gap-4 sm:grid-cols-2">
          {!belongsToExistingTicket && <Field label="Cliente *" className="sm:col-span-2">
            <input className="field" required list="triage-client-options" value={clientQuery} onChange={event => selectClientByName(event.target.value)} placeholder="Escribe para buscar" />
            <datalist id="triage-client-options">{clients.map(client => <option key={client.id} value={client.name} />)}</datalist>
          </Field>}
          <Field label="Nombre del contacto"><input className="field" value={contactName} onChange={event => setContactName(event.target.value)} placeholder="Quién reportó el problema" /></Field>
          <Field label="Correo del contacto *"><input className="field" required type="email" value={contactEmail} onChange={event => setContactEmail(event.target.value)} placeholder="contacto@cliente.com" /></Field>
          {!belongsToExistingTicket && <>
            <Field label="Prioridad"><GlassSelect label="Prioridad" value={priority} options={priorityOptions()} onChange={value => setPriority(value as TicketPriority)} /></Field>
            <Field label="Responsable"><GlassSelect label="Responsable" value={assigneeUserId} options={memberOptions(members)} onChange={setAssigneeUserId} /></Field>
          </>}
        </div>
        {contactEmail.trim().toLowerCase() !== (item.sender_email ?? '').toLowerCase() && <p className="text-xs text-muted">Vas a registrar un contacto distinto al remitente original ({item.sender_email}). Sirve cuando alguien interno respondió en nombre del cliente real.</p>}
        {error && <Alert tone="danger" onDismiss={() => setError('')}>{error}</Alert>}
      </form>
    </Modal>
  )
}

// Acciones masivas de la cola (solo supervisores). Mismo aviso que el detalle (CONFIRM_STATUS), en plural.
const BULK_STATUS = {
  resolved: { verb: 'Marcar resueltos', done: (n: number) => `Se marcaron como resueltos ${n} ticket${n === 1 ? '' : 's'}.` },
  closed: { verb: 'Cerrar', done: (n: number) => `Se cerraron ${n} ticket${n === 1 ? '' : 's'}.` },
} as const

const LIVE_QUEUE_SOURCES: LiveSource[] = [{ table: 'support_tickets' }, { table: 'support_email_intake' }]

function QueueSkeleton() {
  return <div className="grid gap-3 p-3 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-[196px]" />)}</div>
}

export function TicketQueuePage() {
  const [params, setParams] = useSearchParams()
  const confirm = useConfirm()
  const isSupervisor = useAuth().member?.role === 'supervisor'
  // Selección para cerrar/resolver en masa. Se limpia al recargar y al cambiar
  // filtros, para que nunca quede seleccionado algo que ya no se ve.
  const [selectedTickets, setSelectedTickets] = useState<string[]>([])
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkNotice, setBulkNotice] = useState<{ tone: 'ok' | 'danger' | 'warn'; text: string } | null>(null)
  // Cierre/resolución masiva en curso: el diálogo pide una sola explicación para todos.
  const [bulkClosing, setBulkClosing] = useState<{ status: 'resolved' | 'closed'; ids: string[] } | null>(null)
  const [bulkError, setBulkError] = useState('')
  const [tickets, setTickets] = useState<TicketListItem[]>([])
  const [triageItems, setTriageItems] = useState<EmailIntakeItem[]>([])
  const [resolvingItem, setResolvingItem] = useState<EmailIntakeItem | null>(null)
  // Descarte de correos de triage desde la cola misma: uno por uno, o por
  // volumen seleccionando varios. Se lleva aparte del `error` general de la
  // página: un fallo al descartar no debe reemplazar la cola por la pantalla de error.
  const [selectedTriage, setSelectedTriage] = useState<string[]>([])
  const [triageBusy, setTriageBusy] = useState(false)
  const [triageError, setTriageError] = useState('')
  const [references, setReferences] = useState<ReferenceData>({ clients: [], contacts: [], members: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [ageSettings, setAgeSettings] = useState<TicketAgeSettings>(DEFAULT_TICKET_AGE_SETTINGS)
  const [now, setNow] = useState(0)

  // `silent`: recarga en vivo (Realtime). No muestra el esqueleto, no reemplaza la
  // cola por un error pasajero y conserva las selecciones de lo que sigue existiendo.
  const load = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    if (!silent) { setLoading(true); setError('') }
    try {
      const [data, settings, triage] = await Promise.all([fetchTickets(), fetchTicketAgeSettings(), fetchNeedsTriageIntake()])
      setTickets(data.tickets)
      setReferences(data.references)
      setAgeSettings(settings)
      setTriageItems(triage)
      if (silent) {
        const ticketIds = new Set(data.tickets.map(ticket => ticket.id))
        const triageIds = new Set(triage.map(item => item.id))
        setSelectedTickets(current => current.filter(id => ticketIds.has(id)))
        setSelectedTriage(current => current.filter(id => triageIds.has(id)))
      } else {
        setSelectedTriage([])
        setSelectedTickets([])
      }
      setNow(Date.now())
    } catch (caught) {
      if (!silent) setError(errorMessage(caught, 'No fue posible cargar la cola.'))
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  // Tickets nuevos, cambios de estado y correos por clasificar aparecen solos.
  // En pausa mientras el modal de triage está abierto, para no mover la cola bajo el usuario.
  useLiveRefresh('queue', LIVE_QUEUE_SOURCES, () => void load({ silent: true }), { enabled: !resolvingItem && !bulkBusy && !bulkClosing })

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- initial Supabase query
    void load()
  }, [load])

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(interval)
  }, [])

  // La búsqueda (?q=) se escribe desde la barra superior (AppShell, atajo S).
  const q = params.get('q') ?? ''
  const status = params.get('status') ?? 'active'
  const priority = params.get('priority') ?? 'all'
  const assignee = params.get('assignee') ?? 'all'
  const client = params.get('client') ?? 'all'

  const setFilter = (key: string, value: string) => {
    setSelectedTickets([])
    const next = new URLSearchParams(params)
    if (!value || value === 'all') next.delete(key)
    else next.set(key, value)
    setParams(next, { replace: true })
  }

  // Las tarjetas del resumen saltan directo a su recorte: status/priority/assignee
  // se fijan juntos y el resto (búsqueda, los otros filtros) se limpia.
  const applyMetricFilter = (next: { status?: string; priority?: string; assignee?: string }) => {
    setSelectedTickets([])
    const nextParams = new URLSearchParams(params)
    nextParams.delete('q')
    for (const key of ['status', 'priority', 'assignee'] as const) {
      const value = next[key] ?? 'all'
      if (value === 'all') nextParams.delete(key)
      else nextParams.set(key, value)
    }
    setParams(nextParams, { replace: true })
  }

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return tickets.filter(ticket => {
      const matchesSearch = !needle || [
        ticketFolio(ticket.ticket_number), ticket.subject, ticket.client?.name,
        ticket.requester?.name, ticket.requester?.email,
      ].some(value => value?.toLowerCase().includes(needle))
      const matchesStatus = status === 'all'
        || (status === 'active' ? ACTIVE_TICKET_STATUSES.includes(ticket.status) : ticket.status === status)
      const matchesPriority = priority === 'all' || ticket.priority === priority
      const matchesAssignee = assignee === 'all'
        || (assignee === 'unassigned' ? !ticket.assignee_user_id : ticket.assignee_user_id === assignee)
      const matchesClient = client === 'all' || ticket.client_id === client
      return matchesSearch && matchesStatus && matchesPriority && matchesAssignee && matchesClient
    })
  }, [tickets, q, status, priority, assignee, client])

  // Lo que se ve en la cola (con sus filtros y en su orden) es lo que el detalle
  // recorre con anterior/siguiente. Se guarda solo ya cargado: guardar la lista
  // vacía del primer render borraría la navegación del detalle al volver.
  useEffect(() => {
    if (loading || error) return
    saveQueueNavigation({
      entries: filtered.map(ticket => ({ id: ticket.id, ticketNumber: ticket.ticket_number, subject: ticket.subject })),
      search: params.toString(),
    })
  }, [filtered, loading, error, params])

  const metrics = useMemo(() => ({
    active: tickets.filter(ticket => ACTIVE_TICKET_STATUSES.includes(ticket.status)).length,
    urgent: tickets.filter(ticket => ACTIVE_TICKET_STATUSES.includes(ticket.status) && ticket.priority === 'urgent').length,
    waiting: tickets.filter(ticket => ticket.status === 'waiting_customer').length,
    scheduled: tickets.filter(ticket => ticket.status === 'scheduled').length,
    unassigned: tickets.filter(ticket => ACTIVE_TICKET_STATUSES.includes(ticket.status) && !ticket.assignee_user_id).length,
  }), [tickets])

  const allTriageSelected = triageItems.length > 0 && selectedTriage.length === triageItems.length

  const toggleTriage = (id: string) => {
    setTriageError('')
    setSelectedTriage(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id])
  }

  const removeTriageItems = (ids: string[]) => {
    setTriageItems(current => current.filter(item => !ids.includes(item.id)))
    setSelectedTriage(current => current.filter(value => !ids.includes(value)))
  }

  const dismissOne = async (item: EmailIntakeItem) => {
    if (!(await confirm({
      title: '¿Descartar este correo?',
      message: `"${item.subject || '(sin asunto)'}" desaparecerá de la bandeja de pendientes. No se creará ningún ticket.`,
      confirmLabel: 'Descartar',
      tone: 'danger',
    }))) return
    setTriageBusy(true); setTriageError('')
    try {
      await dismissEmailIntake(item.id)
      removeTriageItems([item.id])
    } catch (caught) {
      setTriageError(errorMessage(caught, 'No fue posible descartar el correo.'))
    } finally {
      setTriageBusy(false)
    }
  }

  const dismissSelected = async () => {
    const ids = [...selectedTriage]
    if (ids.length === 0) return
    const plural = ids.length === 1 ? '' : 's'
    if (!(await confirm({
      title: `¿Descartar ${ids.length} correo${plural}?`,
      message: `Desaparecerán de la bandeja de pendientes. No se creará ningún ticket.`,
      confirmLabel: `Descartar ${ids.length}`,
      tone: 'danger',
    }))) return
    setTriageBusy(true); setTriageError('')
    try {
      const dismissed = await dismissEmailIntakes(ids)
      removeTriageItems(ids)
      // Puede descartar menos de los seleccionados si alguien más resolvió uno
      // mientras tanto: vale la pena decirlo en vez de fingir que fueron todos.
      if (dismissed < ids.length) {
        setTriageError(`Se descartaron ${dismissed} de ${ids.length}; el resto ya había sido resuelto por alguien más.`)
      }
    } catch (caught) {
      setTriageError(errorMessage(caught, 'No fue posible descartar los correos.'))
    } finally {
      setTriageBusy(false)
    }
  }

  const filtersActive = Boolean(q) || status !== 'active' || priority !== 'all' || assignee !== 'all' || client !== 'all'

  // Solo se seleccionan tickets visibles que no estén cerrados.
  const selectableIds = useMemo(() => filtered.filter(ticket => ticket.status !== 'closed').map(ticket => ticket.id), [filtered])
  // La búsqueda (?q=) cambia desde la barra superior, sin pasar por setFilter: se poda lo que dejó de verse.
  const visibleSelection = selectedTickets.filter(id => selectableIds.includes(id))
  const allTicketsSelected = selectableIds.length > 0 && visibleSelection.length === selectableIds.length

  const toggleTicket = (id: string) => {
    setBulkNotice(null)
    setSelectedTickets(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id])
  }

  const applyBulkStatus = (nextStatus: 'resolved' | 'closed') => {
    const ids = [...visibleSelection]
    if (ids.length === 0) return
    setBulkError('')
    setBulkClosing({ status: nextStatus, ids })
  }

  const submitBulkStatus = async (resolutionNote: string) => {
    if (!bulkClosing) return
    const { status: nextStatus, ids } = bulkClosing
    const copy = BULK_STATUS[nextStatus]
    setBulkBusy(true); setBulkNotice(null); setBulkError('')
    try {
      const changed = await updateTicketsStatus(ids, nextStatus, resolutionNote)
      setBulkClosing(null)
      await load()
      // Puede cambiar menos de los seleccionados si alguien más ya los había movido a ese estado.
      setBulkNotice(changed < ids.length
        ? { tone: 'warn', text: `${copy.done(changed)} ${ids.length - changed} ya tenía${ids.length - changed === 1 ? '' : 'n'} ese estado.` }
        : { tone: 'ok', text: copy.done(changed) })
    } catch (caught) {
      setBulkError(errorMessage(caught, 'No fue posible actualizar los tickets.'))
    } finally {
      setBulkBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Cola de tickets"
        description="Solicitudes ordenadas por actividad reciente."
        actions={<StarButton as={Link} to="/pantalla" target="_blank" rel="noopener noreferrer" title="Abre en una pestaña nueva la vista para dejar en una TV: se actualiza sola"><MonitorPlay size={15} /> Modo pantalla</StarButton>}
      />

      <ActivityTicker />

      {bulkClosing && <ResolutionNoteModal
        status={bulkClosing.status}
        count={bulkClosing.ids.length}
        busy={bulkBusy}
        error={bulkError}
        onCancel={() => setBulkClosing(null)}
        onSubmit={note => void submitBulkStatus(note)}
      />}

      <section aria-label="Resumen de la cola" className="panel grid grid-cols-2 gap-1 p-2 lg:grid-cols-3 xl:grid-cols-5">
        <Kpi icon={CircleDot} label="Activos" value={metrics.active} onClick={() => applyMetricFilter({ status: 'active' })} />
        <Kpi icon={Flame} label="Urgentes" value={metrics.urgent} tone={metrics.urgent ? 'danger' : 'accent'} highlight onClick={() => applyMetricFilter({ status: 'active', priority: 'urgent' })} />
        <Kpi icon={TicketCheck} label="Esperando cliente" value={metrics.waiting} onClick={() => applyMetricFilter({ status: 'waiting_customer' })} />
        <Kpi icon={CalendarClock} label="Agendados" value={metrics.scheduled} onClick={() => applyMetricFilter({ status: 'scheduled' })} />
        <Kpi icon={Users} label="Sin asignar" value={metrics.unassigned} tone={metrics.unassigned ? 'warn' : 'accent'} highlight onClick={() => applyMetricFilter({ status: 'active', assignee: 'unassigned' })} />
      </section>

      {triageItems.length > 0 && (
        <section aria-label="Correos por clasificar" className="space-y-2">
          {/* min-h fijo: la barra no brinca cuando aparece el botón "Descartar N". */}
          <div className="flex min-h-8 items-center justify-between gap-3 px-1">
            <label className="flex cursor-pointer items-center gap-2 text-[13px] font-medium text-muted">
              <input
                type="checkbox"
                className="h-4 w-4 cursor-pointer accent-warn"
                checked={allTriageSelected}
                ref={element => { if (element) element.indeterminate = selectedTriage.length > 0 && !allTriageSelected }}
                onChange={() => { setTriageError(''); setSelectedTriage(allTriageSelected ? [] : triageItems.map(item => item.id)) }}
              />
              {selectedTriage.length > 0
                ? `${selectedTriage.length} seleccionado${selectedTriage.length === 1 ? '' : 's'}`
                : `${triageItems.length} correo${triageItems.length === 1 ? '' : 's'} por clasificar`}
            </label>
            {selectedTriage.length > 0 && (
              <button type="button" className="btn btn-ghost h-7 px-2 text-xs text-danger hover:text-danger" disabled={triageBusy} onClick={() => void dismissSelected()}>
                <Trash2 size={14} /> {triageBusy ? 'Descartando…' : `Descartar ${selectedTriage.length}`}
              </button>
            )}
          </div>
          {triageError && <Alert tone="danger" onDismiss={() => setTriageError('')}>{triageError}</Alert>}
          <ul className="space-y-2">
            {triageItems.map(item => {
              const selected = selectedTriage.includes(item.id)
              const subject = item.subject || '(sin asunto)'
              return (
                <li key={item.id} className={`flex items-center gap-3 rounded-panel border pl-3 pr-1.5 transition-colors ${selected ? 'border-warn/70 bg-warn/15' : 'border-warn/35 bg-warn/[0.07] hover:border-warn/55'}`}>
                  <input type="checkbox" className="h-4 w-4 shrink-0 cursor-pointer accent-warn" checked={selected} onChange={() => toggleTriage(item.id)} aria-label={`Seleccionar "${subject}"`} />
                  {/* La tarjeta no es un <button>: adentro conviven selección, apertura del modal y descarte. */}
                  <button type="button" className="flex min-w-0 flex-1 items-center gap-3 py-3 text-left" onClick={() => setResolvingItem(item)}>
                    <AlertTriangle size={18} className="shrink-0 text-warn" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-fg" title={item.subject ?? ''}>{subject}</span>
                      <span className="block truncate text-xs text-muted">{item.sender_name} &lt;{item.sender_email}&gt; · {item.classification_category ? CATEGORY_LABELS[item.classification_category] : 'Sin clasificar'} · {relativeDate(item.received_at)}</span>
                    </span>
                    <span className="hidden shrink-0 items-center gap-1.5 text-xs font-medium text-warn sm:inline-flex"><Mail size={14} aria-hidden="true" /> Asignar cliente</span>
                  </button>
                  <button type="button" className="btn-icon hover:text-danger" title="Descartar este correo" aria-label={`Descartar "${subject}"`} disabled={triageBusy} onClick={() => void dismissOne(item)}>
                    <Trash2 size={15} />
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <section aria-label="Tickets" className="panel overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5">
          <GlassSelect className="h-8 w-auto text-[13px]" label="Estado" value={status} onChange={value => setFilter('status', value)}
            options={[{ value: 'active', label: 'Tickets activos' }, { value: 'all', label: 'Todos los estados' }, ...statusOptions()]} />
          <GlassSelect className="h-8 w-auto text-[13px]" label="Prioridad" value={priority} onChange={value => setFilter('priority', value)}
            options={[{ value: 'all', label: 'Todas las prioridades' }, ...priorityOptions()]} />
          <GlassSelect className="h-8 w-auto text-[13px]" label="Responsable" value={assignee} onChange={value => setFilter('assignee', value)}
            options={[{ value: 'all', label: 'Todos los responsables' }, { value: 'unassigned', label: 'Sin asignar' }, ...memberOptions(references.members, null)]} />
          <GlassSelect className="h-8 w-auto text-[13px]" label="Cliente" value={client} onChange={value => setFilter('client', value)}
            options={[{ value: 'all', label: 'Todos los clientes' }, ...clientOptions(references.clients)]} />
          {q && (
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-accent/35 bg-accent/10 py-0.5 pl-2.5 pr-1 text-xs text-fg">
              <Search size={12} className="shrink-0 text-accent" aria-hidden="true" />
              <span className="truncate">“{q}”</span>
              <button type="button" className="btn-icon h-5 w-5" aria-label="Quitar búsqueda" onClick={() => setFilter('q', '')}><X size={12} /></button>
            </span>
          )}
          {!loading && !error && <span className="data ml-auto text-muted">{filtered.length} de {tickets.length}</span>}
        </div>

        {isSupervisor && !loading && !error && selectableIds.length > 0 && (
          // min-h fijo: la barra no brinca cuando aparecen los botones al seleccionar.
          <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-3 py-1.5">
            <label className="flex cursor-pointer items-center gap-2 text-[13px] font-medium text-muted">
              <input
                type="checkbox"
                className="h-4 w-4 cursor-pointer"
                checked={allTicketsSelected}
                ref={element => { if (element) element.indeterminate = visibleSelection.length > 0 && !allTicketsSelected }}
                onChange={() => { setBulkNotice(null); setSelectedTickets(allTicketsSelected ? [] : selectableIds) }}
              />
              {visibleSelection.length > 0
                ? `${visibleSelection.length} seleccionado${visibleSelection.length === 1 ? '' : 's'}`
                : 'Seleccionar visibles'}
            </label>
            {visibleSelection.length > 0 && (
              <div className="ml-auto flex flex-wrap gap-2">
                <button type="button" className="btn h-8" disabled={bulkBusy} onClick={() => void applyBulkStatus('resolved')}>
                  <CheckCircle2 size={14} className="text-ok" aria-hidden="true" /> {BULK_STATUS.resolved.verb}
                </button>
                <button type="button" className="btn btn-primary h-8" disabled={bulkBusy} onClick={() => void applyBulkStatus('closed')}>
                  <CircleSlash size={14} aria-hidden="true" /> {bulkBusy ? 'Guardando…' : BULK_STATUS.closed.verb}
                </button>
              </div>
            )}
          </div>
        )}
        {bulkNotice && <div className="px-3 pt-3"><Alert tone={bulkNotice.tone} onDismiss={() => setBulkNotice(null)}>{bulkNotice.text}</Alert></div>}

        {loading ? <QueueSkeleton /> : error ? <ErrorState message={error} retry={() => void load()} /> : filtered.length === 0 ? (
          <EmptyState
            title="No hay tickets que coincidan"
            description={tickets.length ? 'Cambia los filtros o la búsqueda para ver más tickets.' : 'Crea el primer ticket a partir de un correo de soporte.'}
            action={filtersActive && tickets.length > 0 ? <button type="button" className="btn" onClick={() => setParams(new URLSearchParams(), { replace: true })}>Quitar filtros</button> : undefined}
          />
        ) : (
          <div className="grid gap-3 p-3 sm:grid-cols-2 xl:grid-cols-3">
            {filtered.map(ticket => {
              const selectable = isSupervisor && ticket.status !== 'closed'
              return <TicketCard key={ticket.id} ticket={ticket} now={now} ageSettings={ageSettings} selected={selectable && visibleSelection.includes(ticket.id)} onToggle={selectable ? () => toggleTicket(ticket.id) : undefined} />
            })}
          </div>
        )}
      </section>

      {resolvingItem && (
        <TriageResolveModal
          item={resolvingItem}
          clients={references.clients}
          members={references.members}
          onClose={() => setResolvingItem(null)}
          onResolved={() => { setResolvingItem(null); void load() }}
          onDismissed={() => { setResolvingItem(null); void load() }}
        />
      )}
    </div>
  )
}
