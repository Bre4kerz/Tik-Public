import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, CircleSlash, TicketPlus, X, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import { fetchRecentActivity } from '../api'
import { activityNote, activitySentence, groupActivity, type ActivityEntry } from '../activity'
import type { ActivityItem } from '../types'
import { useLiveRefresh, type LiveSource } from '../useLiveRefresh'
import { relativeDate } from '../../../shared/ui'
import './activityTicker.css'

const LIVE_ACTIVITY_SOURCES: LiveSource[] = [{ table: 'support_ticket_events' }]
const MAX_ENTRIES = 8
const WINDOW_MS = 60 * 60_000 // solo lo de la última hora
const ROTATE_MS = 7_000 // cuánto se queda cada frase
const FRESH_MS = 2 * 60_000 // cuánto se resalta algo recién pasado
const CLOCK_MS = 30_000 // para que "Hace 2 min" avance y lo viejo salga aunque no rote
const POP_MS = 6_000 // cuánto se queda el aviso emergente (igual que su animación en el CSS)
// Al reconectarse se recarga todo: lo que "aparece" entonces pudo pasar hace
// rato y no amerita aviso. Solo salta lo que de verdad acaba de pasar.
const POP_MAX_AGE_MS = 2 * 60_000

const ICONS: Record<ActivityItem['kind'], LucideIcon> = { created: TicketPlus, resolved: CheckCircle2, closed: CircleSlash }

/**
 * Banner de actividad de la cola y del modo pantalla: "Ana cerró TIK-000074
 * de Cliente X", rotando entre lo de la última hora. Se actualiza en vivo con
 * los eventos del historial (support_ticket_events). Lo que pasa mientras la
 * pantalla está abierta salta como aviso emergente y entra primero al banner.
 * Es secundario: si no carga, no se muestra.
 */
export function ActivityTicker({ variant = 'queue' }: { variant?: 'queue' | 'wallboard' }) {
  const [items, setItems] = useState<ActivityItem[] | null>(null)
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [popped, setPopped] = useState<ActivityEntry | null>(null)
  // Ids ya vistos. null hasta la primera carga: lo que ya había al abrir no salta.
  const knownIds = useRef<Set<number> | null>(null)

  const load = useCallback(async () => {
    try {
      const next = await fetchRecentActivity(40)
      const loadedAt = Date.now()
      if (knownIds.current) {
        const known = knownIds.current
        const arrived = next.filter(item => !known.has(item.id) && loadedAt - new Date(item.created_at).getTime() < POP_MAX_AGE_MS)
        if (arrived.length) setPopped(groupActivity(arrived)[0])
      }
      knownIds.current = new Set(next.map(item => item.id))
      setItems(next)
      setNow(loadedAt)
    } catch (caught) {
      // Se queda con lo último que tenía; sin datos nunca, el banner no aparece.
      if (import.meta.env.DEV) console.warn('[tik:activity]', caught)
    }
  }, [])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- carga inicial de Supabase
    void load()
  }, [load])
  useLiveRefresh(`activity-${variant}`, LIVE_ACTIVITY_SOURCES, () => void load())

  useEffect(() => {
    if (!popped) return
    const hide = window.setTimeout(() => setPopped(null), POP_MS)
    return () => window.clearTimeout(hide)
  }, [popped])

  const entries = useMemo(() => groupActivity((items ?? []).filter(item => now - new Date(item.created_at).getTime() < WINDOW_MS)).slice(0, MAX_ENTRIES), [items, now])

  // Llegó algo nuevo: se muestra de inmediato, sin esperar su turno.
  const topKey = entries[0]?.key
  const [seenTopKey, setSeenTopKey] = useState(topKey)
  if (topKey !== seenTopKey) {
    setSeenTopKey(topKey)
    setIndex(0)
  }

  useEffect(() => {
    if (entries.length < 2 || paused) return
    const rotate = window.setInterval(() => setIndex(current => (current + 1) % entries.length), ROTATE_MS)
    return () => window.clearInterval(rotate)
  }, [entries.length, paused, topKey])

  useEffect(() => {
    const clock = window.setInterval(() => setNow(Date.now()), CLOCK_MS)
    return () => window.clearInterval(clock)
  }, [])

  if (items === null) return null
  const current = entries.length ? entries[index % entries.length] : null
  const fresh = current ? now - new Date(current.created_at).getTime() < FRESH_MS : false

  return <div className="activity-ticker-wrap">
    <section
      className={`activity-ticker is-${variant}${fresh ? ' is-fresh' : ''}${popped ? ' is-popping' : ''}`}
      aria-label="Actividad reciente"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className="activity-ticker-label"><span className="activity-ticker-dot" aria-hidden="true" />Actividad</span>
      <div className="activity-ticker-viewport">
        {current
          ? <TickerEntry key={current.key} entry={current} linked={variant === 'queue'} />
          : <span className="activity-ticker-empty">Sin actividad en la última hora</span>}
      </div>
      {current && <time className="activity-ticker-time" dateTime={current.created_at}>{relativeDate(current.created_at)}</time>}
      {entries.length > 1 && variant === 'queue' && (
        <span className="activity-ticker-count" aria-label={`${index % entries.length + 1} de ${entries.length}`}>{index % entries.length + 1}/{entries.length}</span>
      )}
    </section>
    {popped && <ActivityToast key={popped.key} entry={popped} linked={variant === 'queue'} onDismiss={() => setPopped(null)} />}
  </div>
}

/** Aviso emergente de lo que acaba de pasar; se va solo a los POP_MS. */
function ActivityToast({ entry, linked, onDismiss }: { entry: ActivityEntry; linked: boolean; onDismiss: () => void }) {
  const Icon = ICONS[entry.kind]
  const note = activityNote(entry, 220)
  const sentence = activitySentence(entry).map((segment, position) => segment.strong
    ? <strong key={position}>{segment.text}</strong>
    : <span key={position}>{segment.text}</span>)
  const ticketId = entry.items.length === 1 ? entry.items[0].ticket_id : null

  return (
    <div className={`activity-toast kind-${entry.kind}`} role="status">
      <span className="activity-toast-icon"><Icon aria-hidden="true" /></span>
      <div className="activity-toast-body">
        <p className="activity-toast-when">Ahora mismo</p>
        <p className="activity-toast-text">{linked && ticketId ? <Link to={`/tickets/${ticketId}`} onClick={onDismiss}>{sentence}</Link> : sentence}</p>
        {note && <p className="activity-toast-note">{note}</p>}
      </div>
      <button type="button" className="activity-toast-close" onClick={onDismiss} aria-label="Cerrar aviso"><X size={14} /></button>
    </div>
  )
}

function TickerEntry({ entry, linked }: { entry: ActivityEntry; linked: boolean }) {
  const Icon = ICONS[entry.kind]
  const note = activityNote(entry)
  const sentence = activitySentence(entry).map((segment, position) => segment.strong
    ? <strong key={position}>{segment.text}</strong>
    : <span key={position}>{segment.text}</span>)
  const ticketId = entry.items.length === 1 ? entry.items[0].ticket_id : null

  return (
    <p className={`activity-ticker-entry kind-${entry.kind}`}>
      <Icon className="activity-ticker-icon" aria-hidden="true" />
      <span className="activity-ticker-text">
        {linked && ticketId ? <Link to={`/tickets/${ticketId}`} title={entry.items[0].subject}>{sentence}</Link> : sentence}
        {note && <span className="activity-ticker-note">: {note}</span>}
      </span>
    </p>
  )
}
