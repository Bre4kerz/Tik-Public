import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import {
  ArrowLeft, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, History, Lightbulb, Mail, MessageSquareText,
  NotebookPen, Paperclip, Pencil, RefreshCw, Send, SlidersHorizontal, UserRound, UserRoundPlus,
} from 'lucide-react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../../../contexts/AuthContext'
import {
  TICKET_PRIORITIES, TICKET_STATUSES, addManualMessage, confirmOutboundSent,
  createGraphReplyAllDraft, createOutboundDraft, deleteDraftMessage, fetchTicket, getAttachmentUrl,
  moveTicketArea, reassignTicketContact, updateTicket, uploadAttachments, validateAttachments, type ReferenceData,
} from '../api'
import { openMailDraft } from '../mail/manualOutlook'
import {
  AREA_LABELS, PRIORITY_LABELS, STATUS_LABELS, isDoneStatus, ticketFolio, type SupportArea,
  type TicketAttachment, type TicketDetail, type TicketMessage,
  type TicketPriority, type TicketStatus,
} from '../types'
import {
  Alert, ErrorState, Field, FileList, formatDate, LoadingScreen, PanelHeader, PriorityBadge, priorityColor,
  Segmented, StatusBadge, statusColor, useAutosizeTextarea,
} from '../../../shared/ui'
import { useConfirm, type ConfirmOptions } from '../../../shared/confirm'
import { findNeighbors, readQueueNavigation, type QueueNavigationEntry } from '../queueNavigation'
import { MessageCard } from '../components/MessageCard'
import { useLiveRefresh, type LiveSource } from '../useLiveRefresh'
import { memberOptions } from '../components/options'
import { ResolutionNoteModal } from '../components/ResolutionNoteModal'
import { GlassSelect } from '../../../shared/ui/GlassSelect'

const CONFIRM_STATUS: Partial<Record<TicketStatus, ConfirmOptions>> = {
  closed: { title: '¿Cerrar este ticket?', message: 'Saldrá de la cola activa. Si el cliente vuelve a responder en el mismo hilo, se reabrirá solo.', confirmLabel: 'Cerrar ticket' },
  resolved: { title: '¿Marcar como resuelto?', message: 'Saldrá de la cola activa. Si el cliente vuelve a responder en el mismo hilo, se reabrirá solo.', confirmLabel: 'Marcar resuelto' },
}

type ComposerMode = 'reply' | 'inbound' | 'internal'

const COMPOSER_MODES = [
  { value: 'reply' as const, label: 'Responder', icon: Send },
  { value: 'inbound' as const, label: 'Registrar recibido', icon: Mail },
  { value: 'internal' as const, label: 'Nota interna', icon: NotebookPen },
]

const COMPOSER_PLACEHOLDER: Record<ComposerMode, string> = {
  reply: 'Escribe la respuesta que abrirás en Outlook',
  inbound: 'Pega la respuesta recibida del cliente',
  internal: 'Registra diagnóstico, avances o indicaciones internas',
}

// <input type="datetime-local"> espera "AAAA-MM-DDTHH:mm" en hora LOCAL (sin
// zona horaria): convierte desde/hacia el ISO en UTC que guarda la base.
function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

// Intenta abrir un Reply All real (mismo hilo, destinatarios y cita, vía
// Graph) antes de caer al mailto: de siempre. Devuelve el enlace del borrador si
// lo logró (e intentó abrir la pestaña); null si el ticket no tiene correo de Graph que
// enlazar o si Graph todavía no está disponible (p. ej. falta el permiso
// Mail.ReadWrite en Entra ID), para que el llamador siga con openMailDraft
// sin que el agente note nada raro. Decisión explícita (2026-09-11): dar
// seguimiento sobre el mismo hilo es más importante que qué app abre, así que
// esto abre Outlook Web (webLink), no la app de escritorio.
async function openViaGraphReplyAll(ticketId: string, body: string): Promise<string | null> {
  try {
    const result = await createGraphReplyAllDraft(ticketId, body)
    if (result.graphAvailable && result.webLink) {
      window.open(result.webLink, '_blank', 'noopener,noreferrer')
      return result.webLink
    }
  } catch {
    // Sin Graph disponible todavía: cae a mailto: silenciosamente.
  }
  return null
}

// El navegador puede bloquear la pestaña si Graph tardó, y con `noopener` no hay
// forma de saberlo: el aviso siempre lleva el enlace.
function replyReadyNotice(webLink: string, detail: string): ReactNode {
  return <>Reply All listo en Outlook (mismo hilo y destinatarios del correo original). {detail} <a className="font-medium text-accent underline" href={webLink} target="_blank" rel="noopener noreferrer">Abrir borrador</a></>
}

// Colorea el punto de la línea de tiempo con el mismo color que ya usa el
// badge del estado/prioridad al que cambió, para seguir la historia del
// ticket de un vistazo. Prioriza el cambio de estado sobre el de prioridad.
function eventDotColor(event: TicketDetail['events'][number]): string {
  const statusTo = event.changes.status?.to as TicketStatus | undefined
  if (statusTo) return statusColor(statusTo)
  const priorityTo = event.changes.priority?.to as TicketPriority | undefined
  if (priorityTo) return priorityColor(priorityTo)
  return 'rgb(var(--c-accent))'
}

function eventDescription(event: TicketDetail['events'][number], references: ReferenceData): string {
  if (event.event_type === 'ticket.created') return 'Ticket creado'
  const labels: Record<string, string> = { status: 'Estado', priority: 'Prioridad', assignee_user_id: 'Responsable', subject: 'Asunto', requester_contact_id: 'Contacto', area: 'Área', level: 'Nivel' }
  // La explicación de la solución se muestra aparte, como cita, debajo del cambio de estado.
  const entries = Object.entries(event.changes).filter(([field]) => field !== 'resolution_note')
  if (!entries.length) return event.changes.resolution_note ? 'Solución actualizada' : 'Ticket actualizado'
  return entries.map(([field, change]) => {
    let next = String(change.to ?? 'Sin asignar')
    if (field === 'status' && change.to) next = STATUS_LABELS[change.to as TicketStatus]
    if (field === 'priority' && change.to) next = PRIORITY_LABELS[change.to as TicketPriority]
    if (field === 'assignee_user_id' && change.to) next = references.members.find(member => member.user_id === change.to)?.display_name || 'Usuario'
    if (field === 'requester_contact_id' && change.to) next = references.contacts.find(contact => contact.id === change.to)?.name || 'Contacto'
    if (field === 'area' && change.to) next = AREA_LABELS[change.to as SupportArea]
    if (field === 'level' && change.to) next = `L${change.to}`
    return `${labels[field] ?? field}: ${next}`
  }).join(' · ')
}

function ActivityTimeline({ events, references }: { events: TicketDetail['events']; references: ReferenceData }) {
  const recent = events.slice().reverse().slice(0, 12)
  return (
    <ol className="px-4 py-3">
      {recent.map((event, index) => (
        <li key={event.id} className="relative flex gap-3 pb-4 last:pb-0">
          {index < recent.length - 1 && <span className="absolute bottom-0 left-[4px] top-3.5 w-px bg-line" aria-hidden="true" />}
          <span
            className="relative z-[1] mt-1 h-[9px] w-[9px] shrink-0 rounded-full ring-2 ring-surface"
            style={{ background: eventDotColor(event), boxShadow: `0 0 0 4px color-mix(in srgb, ${eventDotColor(event)} 18%, transparent)` }}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="text-[13px] leading-snug text-fg/90">{eventDescription(event, references)}</p>
            {typeof event.changes.resolution_note?.to === 'string' && (
              <p className="mt-1 whitespace-pre-line border-l-2 border-line pl-2 text-xs leading-relaxed text-muted">{String(event.changes.resolution_note?.to)}</p>
            )}
            <time className="data text-muted">{formatDate(event.created_at)}</time>
          </div>
        </li>
      ))}
    </ol>
  )
}

// Con anterior/siguiente se cambia de ticket sin salir de esta ruta, y React
// reutilizaría el mismo componente: el texto a medio escribir, los adjuntos
// elegidos o el modo del compositor se "pasarían" al ticket siguiente. La key
// por ticketId monta cada ticket desde cero.
export function TicketDetailPage() {
  const { ticketId } = useParams()
  return <TicketDetailView key={ticketId} />
}

function TicketDetailView() {
  const { ticketId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { user, member } = useAuth()
  const isSupervisor = member?.role === 'supervisor'
  const confirm = useConfirm()
  const [ticket, setTicket] = useState<TicketDetail | null>(null)
  const [references, setReferences] = useState<ReferenceData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<ReactNode>((location.state as { notice?: string } | null)?.notice ?? '')
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState<ComposerMode>('reply')
  const [body, setBody] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [contactEditing, setContactEditing] = useState(false)
  const [contactMode, setContactMode] = useState<'existing' | 'new'>('existing')
  const [contactSelectId, setContactSelectId] = useState('')
  const [newContactName, setNewContactName] = useState('')
  const [newContactEmail, setNewContactEmail] = useState('')
  const [newContactPhone, setNewContactPhone] = useState('')
  const [contactSaving, setContactSaving] = useState(false)
  const [closingAs, setClosingAs] = useState<'resolved' | 'closed' | null>(null)
  const [closingError, setClosingError] = useState('')
  const bodyRef = useRef<HTMLTextAreaElement | null>(null)
  useAutosizeTextarea(bodyRef, body)

  // Anterior/siguiente según la lista que dejó la cola (sus filtros y su orden).
  // Se lee una vez al montar: es la foto de la cola al momento de abrir el ticket.
  const [queueNavigation] = useState(readQueueNavigation)
  const neighbors = useMemo(() => (ticketId ? findNeighbors(queueNavigation, ticketId) : null), [queueNavigation, ticketId])
  const backToQueue = queueNavigation?.search ? `/tickets?${queueNavigation.search}` : '/tickets'

  const goToTicket = async (entry: QueueNavigationEntry) => {
    // Cambiar de ticket descarta el compositor (cada ticket se monta desde
    // cero): avisar antes de perder una respuesta a medio escribir.
    if ((body.trim() || files.length > 0) && !(await confirm({
      title: 'Tienes una respuesta sin enviar',
      message: `Si cambias a ${ticketFolio(entry.ticketNumber)}, se perderá lo que escribiste en este ticket.`,
      confirmLabel: 'Descartar y cambiar',
      cancelLabel: 'Quedarme aquí',
      tone: 'danger',
    }))) return
    navigate(`/tickets/${entry.id}`)
  }

  const load = useCallback(async () => {
    if (!ticketId) return
    setLoading(true); setError('')
    try { const data = await fetchTicket(ticketId); setTicket(data.ticket); setReferences(data.references) }
    catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)) }
    finally { setLoading(false) }
  }, [ticketId])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- initial Supabase query
    void load()
  }, [load])

  // Cambios de este ticket hechos por otros (estado, responsable, correo nuevo) aparecen solos.
  // load() solo reemplaza `ticket`: el texto a medio escribir y los adjuntos del compositor no se tocan.
  const liveSources = useMemo<LiveSource[]>(() => ticketId
    ? [{ table: 'support_tickets', filter: `id=eq.${ticketId}` }, { table: 'support_messages', filter: `ticket_id=eq.${ticketId}` }]
    : [], [ticketId])
  useLiveRefresh(`ticket-${ticketId}`, liveSources, () => void load(), { enabled: Boolean(ticketId) && !busy && !contactSaving })

  const attachmentsByMessage = useMemo(() => {
    const grouped = new Map<string, TicketAttachment[]>()
    ticket?.attachments.forEach(attachment => grouped.set(attachment.message_id, [...(grouped.get(attachment.message_id) ?? []), attachment]))
    return grouped
  }, [ticket?.attachments])

  const otherClientContacts = useMemo(
    () => references?.contacts.filter(contact => contact.client_id === ticket?.client_id && contact.id !== ticket?.requester_contact_id) ?? [],
    [references, ticket?.client_id, ticket?.requester_contact_id],
  )

  // Dar seguimiento sobre el mismo hilo es prioridad máxima (2026-09-11): si el
  // ticket no tiene ningún correo entrante real de Graph (creado a mano, o de
  // antes de que existiera la ingesta automática), no hay hilo que Reply All
  // pueda preservar y la respuesta caerá forzosamente en un mailto: separado.
  const hasGraphThread = useMemo(
    () => ticket?.messages.some(message => message.direction === 'inbound' && message.provider === 'microsoft_graph' && Boolean(message.provider_message_id)) ?? false,
    [ticket?.messages],
  )

  const openContactEdit = () => {
    setContactMode(otherClientContacts.length ? 'existing' : 'new')
    setContactSelectId(otherClientContacts[0]?.id ?? '')
    setNewContactName(''); setNewContactEmail(''); setNewContactPhone('')
    setContactEditing(true)
  }

  const saveContact = async () => {
    if (!ticket) return
    setContactSaving(true); setError('')
    try {
      if (contactMode === 'existing') {
        if (!contactSelectId) throw new Error('Selecciona un contacto.')
        await reassignTicketContact({ ticketId: ticket.id, mode: 'existing', contactId: contactSelectId })
      } else {
        if (!newContactName.trim() || !newContactEmail.trim()) throw new Error('Captura nombre y correo del nuevo contacto.')
        await reassignTicketContact({ ticketId: ticket.id, mode: 'new', name: newContactName, email: newContactEmail, phone: newContactPhone })
      }
      setContactEditing(false)
      setNotice('Contacto del ticket actualizado.')
      await load()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setContactSaving(false)
    }
  }

  const mutateTicket = async (changes: Parameters<typeof updateTicket>[1]) => {
    if (!ticketId) return
    setBusy(true); setError('')
    try { await updateTicket(ticketId, changes); await load() }
    catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)) }
    finally { setBusy(false) }
  }

  // Al moverlo, el ticket deja de ser visible para esta área: se regresa a la cola.
  const moveToArea = async (area: SupportArea) => {
    if (!ticketId || !(await confirm({
      title: `¿Mover a ${AREA_LABELS[area]}?`,
      message: `El ticket pasará a la cola de ${AREA_LABELS[area]}, sin responsable, y dejarás de verlo. Queda registrado en el historial.`,
      confirmLabel: `Mover a ${AREA_LABELS[area]}`,
    }))) return
    setBusy(true); setError('')
    try { await moveTicketArea(ticketId, area); navigate(backToQueue) }
    catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); setBusy(false) }
  }

  const changeStatus = async (nextStatus: TicketStatus) => {
    // Sacarlo de la cola pide "¿Cómo se resolvió?". De resuelto a cerrado (o al
    // revés) ya trae su explicación y basta la confirmación de siempre.
    if (ticket && ticket.status !== nextStatus && isDoneStatus(nextStatus) && (!isDoneStatus(ticket.status) || !ticket.resolution_note)) {
      setClosingError('')
      setClosingAs(nextStatus as 'resolved' | 'closed')
      return
    }
    const confirmOptions = ticket?.status !== nextStatus ? CONFIRM_STATUS[nextStatus] : undefined
    if (confirmOptions && !(await confirm(confirmOptions))) return
    void mutateTicket({ status: nextStatus })
  }

  const submitResolution = async (note: string) => {
    if (!ticketId || !closingAs) return
    setBusy(true); setClosingError('')
    try {
      await updateTicket(ticketId, { status: closingAs, resolution_note: note })
      setClosingAs(null)
      await load()
    } catch (caught) {
      setClosingError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  const chooseFiles = (next: File[]) => {
    try { const merged = [...files, ...next]; validateAttachments(merged); setFiles(merged); setError('') }
    catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)) }
  }

  const submitMessage = async (event: FormEvent) => {
    event.preventDefault()
    if (!ticket || !user || !body.trim()) return
    setBusy(true); setError(''); setNotice('')
    try {
      if (mode === 'reply') {
        const draft = await createOutboundDraft(ticket.id, body)
        if (files.length) await uploadAttachments(ticket.id, draft.id, files, user.id)
        const webLink = await openViaGraphReplyAll(ticket.id, draft.body)
        if (webLink) {
          setNotice(replyReadyNotice(webLink, files.length
            ? 'Outlook no recibe adjuntos automáticamente: agrégalos ahí antes de enviar.'
            : 'Revisa y da Enviar ahí.'))
        } else {
          const result = await openMailDraft({ to: draft.recipient_email ?? ticket.requester?.email ?? '', subject: draft.subject ?? `Re: [${ticketFolio(ticket.ticket_number)}] ${ticket.subject}`, body: draft.body })
          setNotice(result.bodyMustBeCopied
            ? result.bodyCopied
              ? 'El cuerpo era extenso: quedó copiado. Pégalo en Outlook y agrega los archivos manualmente.'
              : 'El cuerpo era extenso y no pudo copiarse. Cópialo manualmente desde el borrador del ticket.'
            : files.length
              ? 'Outlook no recibe adjuntos automáticamente. Agrégalos manualmente antes de enviar.'
              : 'Cuando envíes el correo en Outlook, regresa y confirma el envío.')
        }
      } else {
        const message = await addManualMessage(ticket.id, mode, body)
        if (files.length) await uploadAttachments(ticket.id, message.id, files, user.id)
        setNotice(mode === 'inbound' ? 'Respuesta del cliente registrada.' : 'Nota interna agregada.')
      }
      setBody(''); setFiles([]); await load()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally { setBusy(false) }
  }

  const download = async (attachment: TicketAttachment) => {
    setDownloadingId(attachment.id)
    try { window.open(await getAttachmentUrl(attachment), '_blank', 'noopener,noreferrer') }
    catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)) }
    finally { setDownloadingId(null) }
  }

  const openDraft = async (message: TicketMessage) => {
    if (!ticket) return
    const webLink = await openViaGraphReplyAll(ticket.id, message.body)
    if (webLink) {
      setNotice(replyReadyNotice(webLink, 'Revisa y da Enviar ahí.'))
      return
    }
    try {
      const result = await openMailDraft({ to: message.recipient_email ?? ticket.requester?.email ?? '', subject: message.subject ?? ticket.subject, body: message.body })
      setNotice(result.bodyMustBeCopied ? result.bodyCopied ? 'El cuerpo quedó copiado para pegarlo en Outlook.' : 'Copia manualmente el cuerpo desde este borrador.' : 'Confirma el envío al regresar de Outlook.')
    } catch { setError('No fue posible abrir Outlook. Copia la respuesta manualmente.') }
  }

  const confirmDraft = async (message: TicketMessage) => {
    setBusy(true); setError('')
    try { await confirmOutboundSent(message.id, true); setNotice('Respuesta registrada como enviada; el ticket quedó esperando al cliente.'); await load() }
    catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)) }
    finally { setBusy(false) }
  }

  const deleteDraft = async (message: TicketMessage) => {
    if (!(await confirm({
      title: '¿Eliminar este borrador?',
      message: 'Se perderá el texto que no se ha enviado.',
      confirmLabel: 'Eliminar',
      tone: 'danger',
    }))) return
    setBusy(true); setError('')
    try { await deleteDraftMessage(message.id); setNotice('Borrador eliminado.'); await load() }
    catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)) }
    finally { setBusy(false) }
  }

  // Al abrir un ticket la conversación arranca arriba y baja sola, animada, hasta
  // el último mensaje: así se nota que hay más historial. Solo se desplaza su
  // propia área; Detalles queda en pantalla. Un registro nuevo baja suave. Si el
  // usuario mueve la rueda o hace clic durante la animación, se detiene.
  const conversationRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  const animatedTicketId = useRef<string | null>(null)
  const messageCount = ticket?.messages.length ?? 0
  useLayoutEffect(() => {
    const area = conversationRef.current
    if (!area || !ticket) return
    let frame = 0
    let delay = 0
    let animating = false
    const bottom = () => area.scrollHeight - area.clientHeight
    const toBottom = () => { if (stickToBottom.current && !animating) area.scrollTop = bottom() }
    // En escritorio el cuadro llega justo al borde inferior de la pantalla, así el
    // último mensaje se ve completo sin mover la página.
    const fit = () => {
      if (window.matchMedia('(min-width: 1024px)').matches) {
        const top = area.getBoundingClientRect().top + window.scrollY
        area.style.maxHeight = `${Math.max(320, window.innerHeight - top - 16)}px`
      } else {
        area.style.maxHeight = ''
      }
      toBottom()
    }
    const stop = () => {
      if (!animating) return
      animating = false
      window.cancelAnimationFrame(frame)
      window.clearTimeout(delay)
    }
    const animateToBottom = () => {
      const from = area.scrollTop
      const distance = bottom() - from
      if (distance <= 0) return
      animating = true
      const duration = Math.min(1600, Math.max(700, distance * 0.12))
      const start = performance.now()
      const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / duration)
        // El destino se recalcula: los mensajes pueden terminar de acomodarse mientras baja.
        area.scrollTop = from + (bottom() - from) * ease(t)
        if (t < 1 && animating) frame = window.requestAnimationFrame(step)
        else { animating = false; stickToBottom.current = true }
      }
      frame = window.requestAnimationFrame(step)
    }

    // Se marca como animado hasta que la animación arranca (en desarrollo,
    // StrictMode monta el efecto dos veces y la primera se cancela).
    const isNewTicket = animatedTicketId.current !== ticket.id
    stickToBottom.current = true
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (isNewTicket && !reduceMotion) {
      area.scrollTop = 0
      animating = true // que fit/ResizeObserver no salten al final antes de animar
      fit()
      delay = window.setTimeout(() => { animatedTicketId.current = ticket.id; animating = false; animateToBottom() }, 450)
    } else if (isNewTicket) {
      animatedTicketId.current = ticket.id
      fit()
    } else {
      fit()
      area.scrollTo({ top: bottom(), behavior: reduceMotion ? 'auto' : 'smooth' })
    }

    window.addEventListener('resize', fit)
    const onScroll = () => { if (!animating) stickToBottom.current = area.scrollHeight - area.scrollTop - area.clientHeight < 24 }
    const interrupt = () => { if (animating) { stop(); stickToBottom.current = false } }
    const observer = new ResizeObserver(toBottom)
    for (const child of Array.from(area.children)) observer.observe(child)
    area.addEventListener('scroll', onScroll, { passive: true })
    area.addEventListener('wheel', interrupt, { passive: true })
    area.addEventListener('pointerdown', interrupt)
    area.addEventListener('touchstart', interrupt, { passive: true })
    return () => {
      stop()
      observer.disconnect()
      area.removeEventListener('scroll', onScroll)
      area.removeEventListener('wheel', interrupt)
      area.removeEventListener('pointerdown', interrupt)
      area.removeEventListener('touchstart', interrupt)
      window.removeEventListener('resize', fit)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al cambiar de ticket o de número de mensajes
  }, [ticket?.id, messageCount])

  if (loading && !ticket) return <LoadingScreen label="Cargando ticket…" />
  if (error && !ticket) return <ErrorState message={error} retry={() => void load()} />
  if (!ticket || !references) return <ErrorState message="El ticket no existe o no está disponible." />
  const otherArea: SupportArea = ticket.area === 'servers' ? 'helpdesk' : 'servers'

  return (
    <div className="space-y-4">
      <Link className="inline-flex items-center gap-1.5 text-[13px] text-muted no-underline hover:text-accent" to={backToQueue}>
        <ArrowLeft size={15} aria-hidden="true" /> Volver a tickets
      </Link>

      {/* Franja izquierda del color de la prioridad. */}
      <header className="flex flex-col gap-3 border-l-4 pl-4 sm:flex-row sm:items-start sm:justify-between" style={{ borderLeftColor: priorityColor(ticket.priority) } as CSSProperties}>
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="folio text-[13.5px]">{ticketFolio(ticket.ticket_number)}</span>
            <StatusBadge status={ticket.status} />
            <PriorityBadge priority={ticket.priority} />
          </div>
          <h1 className="text-xl font-semibold leading-tight text-fg [overflow-wrap:anywhere]">{ticket.subject}</h1>
          <p className="mt-1 text-sm text-muted">
            {ticket.client?.name} · {ticket.requester?.name} · <a className="text-accent no-underline hover:underline" href={`mailto:${ticket.requester?.email}`}>{ticket.requester?.email}</a>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {neighbors && (
            <nav className="flex items-center gap-0.5 rounded-control border border-line bg-bg/40 p-0.5" aria-label="Navegar entre tickets de la cola">
              <button type="button" className="btn-icon h-7 w-7" disabled={!neighbors.previous} onClick={() => neighbors.previous && void goToTicket(neighbors.previous)} title={neighbors.previous ? `Anterior: ${ticketFolio(neighbors.previous.ticketNumber)} · ${neighbors.previous.subject}` : 'Es el primero de la cola'} aria-label="Ticket anterior"><ChevronLeft size={16} /></button>
              <span className="data min-w-[64px] px-1 text-center text-muted">{neighbors.position} de {neighbors.total}</span>
              <button type="button" className="btn-icon h-7 w-7" disabled={!neighbors.next} onClick={() => neighbors.next && void goToTicket(neighbors.next)} title={neighbors.next ? `Siguiente: ${ticketFolio(neighbors.next.ticketNumber)} · ${neighbors.next.subject}` : 'Es el último de la cola'} aria-label="Ticket siguiente"><ChevronRight size={16} /></button>
            </nav>
          )}
          <button type="button" className="btn-icon" disabled={busy} onClick={() => void load()} title="Actualizar" aria-label="Actualizar ticket"><RefreshCw size={16} className={loading ? 'animate-spin' : ''} /></button>
        </div>
      </header>

      {ticket.ai_recommendation && (
        <div className="flex items-start gap-3 rounded-panel border border-accent/30 bg-accent/10 px-4 py-3">
          <Lightbulb size={17} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-fg">Recomendación</p>
            <p className="mt-0.5 text-[13px] leading-relaxed text-fg/85">{ticket.ai_recommendation}</p>
          </div>
        </div>
      )}
      {notice && <Alert tone="info" onDismiss={() => setNotice('')}>{notice}</Alert>}
      {error && <Alert tone="danger" onDismiss={() => setError('')}>{error}</Alert>}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-4">
          <section className="panel overflow-hidden" aria-labelledby="conversation-title">
            <PanelHeader id="conversation-title" icon={MessageSquareText} title="Conversación" description={`${ticket.messages.length} registro${ticket.messages.length === 1 ? '' : 's'} en el historial`} />
            <div ref={conversationRef} className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto p-4" tabIndex={0} aria-label="Mensajes del ticket">
              {ticket.messages.map(message => (
                <MessageCard
                  key={message.id}
                  message={message}
                  attachments={attachmentsByMessage.get(message.id) ?? []}
                  onDownload={attachment => void download(attachment)}
                  onOpenDraft={draft => void openDraft(draft)}
                  onConfirmDraft={draft => void confirmDraft(draft)}
                  onDeleteDraft={draft => void deleteDraft(draft)}
                  busy={busy}
                  downloadingId={downloadingId}
                />
              ))}
            </div>
          </section>

          <form className="panel overflow-hidden" onSubmit={submitMessage} aria-label="Agregar al historial">
            <div className="border-b border-line px-3 py-2.5">
              <Segmented label="Tipo de registro" options={COMPOSER_MODES} value={mode} onChange={setMode} className="w-full sm:w-auto" />
            </div>
            <textarea
              ref={bodyRef}
              rows={6}
              required
              value={body}
              onChange={event => setBody(event.target.value)}
              placeholder={COMPOSER_PLACEHOLDER[mode]}
              aria-label="Mensaje"
              className="block min-h-[140px] w-full resize-none bg-transparent px-4 py-3 text-[13.5px] leading-relaxed text-fg outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40"
            />
            {files.length > 0 && <div className="px-3 pb-3"><FileList files={files} columns={2} onRemove={index => setFiles(files.filter((_, i) => i !== index))} /></div>}
            <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2.5">
              <label className="btn btn-ghost cursor-pointer focus-within:ring-2 focus-within:ring-accent/40">
                <Paperclip size={15} aria-hidden="true" /> Adjuntar
                <input type="file" multiple className="sr-only" onChange={event => { chooseFiles(Array.from(event.target.files ?? [])); event.target.value = '' }} />
              </label>
              <button type="submit" className="btn btn-primary" disabled={busy || !body.trim()}>
                {busy ? 'Guardando…' : mode === 'reply' ? <><Mail size={15} /> Abrir en Outlook</> : <><Check size={15} /> Registrar</>}
              </button>
            </div>
            {mode === 'reply' && <p className="border-t border-line bg-bg/30 px-4 py-2.5 text-xs leading-relaxed text-muted">Outlook se abrirá con destinatario, asunto y texto. Por seguridad del navegador, agrega ahí los adjuntos y confirma manualmente el envío al regresar.</p>}
            {mode === 'reply' && !hasGraphThread && <p className="border-t border-warn/40 bg-warn/10 px-4 py-2.5 text-xs leading-relaxed text-warn">Este ticket no tiene un correo original de Outlook enlazado: esta respuesta se enviará como un correo nuevo, no se agregará al hilo.</p>}
          </form>
        </div>

        <aside className="grid min-w-0 gap-4 md:grid-cols-2 lg:sticky lg:top-[4.5rem] lg:max-h-[calc(100dvh-5.5rem)] lg:grid-cols-1 lg:overflow-y-auto lg:overscroll-contain">
          <section className="panel overflow-hidden" aria-labelledby="details-title">
            <PanelHeader id="details-title" icon={SlidersHorizontal} title="Detalles" />
            <div className="space-y-3 p-4">
              <Field label="Estado">
                <GlassSelect label="Estado" className={`font-medium status-${ticket.status}`} disabled={busy} value={ticket.status} options={TICKET_STATUSES.map(value => ({ value, label: STATUS_LABELS[value] }))} onChange={value => void changeStatus(value as TicketStatus)} />
              </Field>
              {ticket.resolution_note && isDoneStatus(ticket.status) && (
                <div className="rounded-control border border-line bg-bg/30 px-3 py-2">
                  <p className="flex items-center gap-1.5 text-xs text-muted"><CheckCircle2 size={13} aria-hidden="true" /> Solución</p>
                  <p className="mt-1 whitespace-pre-line text-[13px] leading-relaxed text-fg">{ticket.resolution_note}</p>
                </div>
              )}
              {ticket.status === 'scheduled' && (
                <Field label="Agendado para">
                  <input className="field" type="datetime-local" disabled={busy} value={toDatetimeLocalValue(ticket.scheduled_for)} onChange={event => void mutateTicket({ scheduled_for: event.target.value ? new Date(event.target.value).toISOString() : null })} />
                </Field>
              )}
              <Field label="Prioridad">
                <GlassSelect label="Prioridad" className={`font-medium priority-${ticket.priority}`} disabled={busy} value={ticket.priority} options={TICKET_PRIORITIES.map(value => ({ value, label: PRIORITY_LABELS[value] }))} onChange={value => void mutateTicket({ priority: value as TicketPriority })} />
              </Field>
              {/* Solo un supervisor cambia el responsable (lo exige también el trigger stamp_support_ticket_assignment). */}
              <Field label="Responsable" hint={isSupervisor ? undefined : 'Solo un supervisor puede cambiar el responsable.'}>
                <GlassSelect label="Responsable" disabled={busy || !isSupervisor} value={ticket.assignee_user_id ?? ''} options={memberOptions(references.members)} onChange={value => void mutateTicket({ assignee_user_id: value || null })} />
              </Field>
              {ticket.assignee_user_id && (
                <p className="-mt-1.5 flex items-center gap-1.5 text-xs text-muted">
                  <UserRoundPlus size={13} aria-hidden="true" />
                  {ticket.assigned_by_user_id
                    ? <span>Asignado por <span className="font-medium text-fg">{ticket.assignedBy?.display_name || ticket.assignedBy?.email || 'un usuario'}</span></span>
                    : <span>Asignado automáticamente</span>}
                  {ticket.assigned_at && <time className="ml-auto" dateTime={ticket.assigned_at}>{formatDate(ticket.assigned_at)}</time>}
                </p>
              )}
              <div>
                <span className="field-label">Área</span>
                <div className="flex items-center gap-2">
                  <span className="text-[13.5px] text-fg">{AREA_LABELS[ticket.area]}{ticket.level ? ` · L${ticket.level}` : ''}</span>
                  <button type="button" className="btn btn-ghost ml-auto" disabled={busy} onClick={() => void moveToArea(otherArea)}>Mover a {AREA_LABELS[otherArea]}</button>
                </div>
              </div>

              <dl className="space-y-3 border-t border-line pt-3">
                <div>
                  <dt className="flex items-center gap-1.5 text-xs text-muted">
                    <UserRound size={13} aria-hidden="true" /> Solicitante
                    {!contactEditing && <button type="button" className="btn-icon ml-auto h-6 w-6" onClick={openContactEdit} title="Cambiar contacto" aria-label="Cambiar contacto"><Pencil size={12} /></button>}
                  </dt>
                  {contactEditing ? (
                    <dd className="mt-2 space-y-2">
                      <Segmented
                        label="Origen del contacto"
                        className="w-full"
                        value={contactMode}
                        onChange={setContactMode}
                        options={[
                          { value: 'existing', label: 'Contacto existente', disabled: !otherClientContacts.length },
                          { value: 'new', label: 'Nuevo contacto' },
                        ]}
                      />
                      {contactMode === 'existing'
                        ? (otherClientContacts.length
                          ? <GlassSelect label="Contacto" className="h-8 text-[13px]" value={contactSelectId} options={otherClientContacts.map(contact => ({ value: contact.id, label: `${contact.name} · ${contact.email}` }))} onChange={setContactSelectId} />
                          : <p className="text-xs text-muted">Este cliente no tiene otros contactos registrados.</p>)
                        : <>
                          <input className="field h-8 text-[13px]" aria-label="Nombre" value={newContactName} onChange={event => setNewContactName(event.target.value)} placeholder="Nombre" />
                          <input className="field h-8 text-[13px]" aria-label="Correo" type="email" value={newContactEmail} onChange={event => setNewContactEmail(event.target.value)} placeholder="Correo" />
                          <input className="field h-8 text-[13px]" aria-label="Teléfono" value={newContactPhone} onChange={event => setNewContactPhone(event.target.value)} placeholder="Teléfono (opcional)" />
                        </>}
                      <div className="flex justify-end gap-2">
                        <button type="button" className="btn btn-ghost h-7 px-2 text-xs" disabled={contactSaving} onClick={() => setContactEditing(false)}>Cancelar</button>
                        <button type="button" className="btn btn-primary h-7 px-2 text-xs" disabled={contactSaving} onClick={() => void saveContact()}>{contactSaving ? 'Guardando…' : 'Guardar'}</button>
                      </div>
                    </dd>
                  ) : (
                    <dd className="mt-0.5 text-[13px] text-fg">{ticket.requester?.name}<span className="block truncate text-xs text-muted">{ticket.requester?.email}</span></dd>
                  )}
                </div>
                <div>
                  <dt className="flex items-center gap-1.5 text-xs text-muted"><Clock size={13} aria-hidden="true" /> Creado</dt>
                  <dd className="mt-0.5 text-[13px] text-fg">{formatDate(ticket.created_at)}</dd>
                </div>
                <div>
                  <dt className="flex items-center gap-1.5 text-xs text-muted"><Clock size={13} aria-hidden="true" /> Última actividad</dt>
                  <dd className="mt-0.5 text-[13px] text-fg">{formatDate(ticket.last_activity_at)}</dd>
                </div>
              </dl>
            </div>
          </section>

          <section className="panel overflow-hidden" aria-labelledby="activity-title">
            <PanelHeader id="activity-title" icon={History} title="Actividad" />
            <ActivityTimeline events={ticket.events} references={references} />
          </section>
        </aside>
      </div>
      {closingAs && <ResolutionNoteModal status={closingAs} busy={busy} error={closingError} onCancel={() => setClosingAs(null)} onSubmit={note => void submitResolution(note)} />}
    </div>
  )
}
