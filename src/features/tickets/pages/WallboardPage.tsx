import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { AlertTriangle, CalendarClock, Clock3, Feather, Inbox, Maximize, Minimize, Music2, PauseCircle, UserRound, Volume2, VolumeX, X } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { fetchNeedsTriageCount, fetchTickets } from '../api'
import { fetchTicketAgeSettings } from '../../settings/api'
import { DEFAULT_TICKET_AGE_SETTINGS, formatTicketAge, isTicketAgePaused, ticketAgeColor, ticketAgeMinutes, type TicketAgeSettings } from '../../settings/ticketAge'
import { ACTIVE_TICKET_STATUSES, AREA_LABELS, ticketFolio, type TicketListItem } from '../types'
import { useAuth } from '../../../contexts/AuthContext'
import { StatusBadge, statusColor } from '../../../shared/ui'
import { wallboardRows } from '../wallboard'
import NeonGlyphs, { type NeonGlyphsProps } from '../components/NeonGlyphs'
import './wallboard.css'
import { useLiveRefresh, type LiveSource } from '../useLiveRefresh'
import { ActivityTicker } from '../components/ActivityTicker'
import { clientLogoUrl } from '../../../shared/clientLogo'
import { useReloadOnNewVersion } from '../useReloadOnNewVersion'

// Fondo: glifos de neón en WebGL, que las tarjetas de vidrio (backdrop-filter)
// desenfocan. Sin interacción con el mouse -- en una TV nadie lo mueve -- y a
// resolución reducida para no cargar de más un equipo que corre días. Un solo lienzo
// para toda la pantalla (nunca uno por fila), y memo + props de módulo para
// que los re-renders de la página no lo toquen.
const WALLBOARD_GLYPHS: NeonGlyphsProps = {
  fontFamily: '"IBM Plex Mono", ui-monospace, Consolas, monospace',
  mouseInteraction: false,
  burstOnClick: false,
  // .wallboard-backdrop ya atenúa el fondo: más brillo y glifos casi hasta el borde.
  brightness: 1.8,
  fade: 0.2,
  // Menos resolución y capas: menos de la mitad del costo por cuadro, casi sin diferencia visible.
  dpr: 0.75,
  depth: 8,
}
const Backdrop = memo(function Backdrop({ light }: { light: boolean }) {
  // Sin glifos (animación WebGL continua) en la versión ligera o con
  // "reducir movimiento": queda un fondo estático con sus mismos colores.
  const [reduceMotion] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
  if (light || reduceMotion) return <div className="wallboard-backdrop is-static" aria-hidden="true" />
  return <div className="wallboard-backdrop" aria-hidden="true"><NeonGlyphs {...WALLBOARD_GLYPHS} /></div>
})

// La TV siempre en oscuro: el fondo es oscuro y el tema claro dejaría
// texto oscuro sobre ella. Se restaura el tema que había al salir (AppShell
// vuelve a aplicar el guardado al montarse).
function useForceDarkTheme() {
  useEffect(() => {
    const root = document.documentElement
    const previous = root.dataset.theme
    root.dataset.theme = 'dark'
    return () => { if (previous) root.dataset.theme = previous; else delete root.dataset.theme }
  }, [])
}

// Modo pantalla: la cola pensada para una TV del área de soporte -- se lee de
// lejos, nadie la toca, y SE ACTUALIZA SOLA (la cola normal carga una vez y no
// vuelve a pedir datos). El orden vive en wallboard.ts.

const REFRESH_MS = 60_000 // respaldo del tiempo real (useLiveRefresh); outlook-sync corre cada 5 min
const LIVE_WALLBOARD_SOURCES: LiveSource[] = [{ table: 'support_tickets' }, { table: 'support_email_intake' }]
const PAGE_MS = 15_000 // cuánto se queda cada página si no caben todos
const CLOCK_MS = 10_000
const STALE_MS = 3 * 60_000 // sin datos frescos en 3 min = avisar en grande
const IDLE_MS = 3_000 // en pantalla completa, esconder cursor y botones
const NEW_MS = 2 * 60_000 // cuánto se resalta un ticket recién llegado
const SOUND_MUTED_KEY = 'wallboard-sound-muted'
const MUSIC_MUTED_KEY = 'wallboard-music-muted'
const SOUND_NEW = '/sounds/ticket-nuevo.mp3'
const SOUND_URGENT = '/sounds/ticket-urgente.mp3'
const BACKGROUND_MUSIC = '/sounds/fondo-pantalla.mp3'

function playSound(src: string) {
  void new Audio(src).play().catch(() => {}) // el navegador puede bloquearlo hasta el primer gesto del usuario
}

function useWakeLock() {
  // Que la TV no se apague/oscurezca sola. El navegador suelta el wake lock
  // cuando la pestaña se oculta, así que se vuelve a pedir al regresar.
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null
    const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } }
    const request = async () => {
      if (!nav.wakeLock || document.visibilityState !== 'visible') return
      try { lock = await nav.wakeLock.request('screen') } catch { /* no soportado o denegado: la pantalla sigue funcionando */ }
    }
    void request()
    document.addEventListener('visibilitychange', request)
    return () => {
      document.removeEventListener('visibilitychange', request)
      void lock?.release().catch(() => {})
    }
  }, [])
}

export type WallboardData = { tickets: TicketListItem[]; settings: TicketAgeSettings; triageCount: number }

async function loadFromSupabase(): Promise<WallboardData> {
  const [data, settings, triageCount] = await Promise.all([fetchTickets(), fetchTicketAgeSettings(), fetchNeedsTriageCount()])
  return { tickets: data.tickets, settings, triageCount }
}

// `source` solo existe para poder ver la pantalla con datos de ejemplo sin
// sesión; la app siempre usa la base real.
// `canExit` = false en la cuenta de pantalla: no tiene a dónde salir (solo ve esta página).
export function WallboardPage({ source = loadFromSupabase, canExit = true }: { source?: () => Promise<WallboardData>; canExit?: boolean }) {
  const { member } = useAuth()
  const [tickets, setTickets] = useState<TicketListItem[] | null>(null)
  const [triageCount, setTriageCount] = useState(0)
  const [settings, setSettings] = useState<TicketAgeSettings>(DEFAULT_TICKET_AGE_SETTINGS)
  const [lastUpdated, setLastUpdated] = useState<number | null>(null)
  const [refreshError, setRefreshError] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(8)
  const [fullscreen, setFullscreen] = useState(() => Boolean(document.fullscreenElement))
  const [idle, setIdle] = useState(false)
  const listRef = useRef<HTMLOListElement>(null)
  // Tickets que aparecieron desde la actualización anterior -> id y cuándo se
  // vieron por primera vez, para resaltarlos NEW_MS. La primera carga no
  // cuenta (si no, todo sería "nuevo" al abrir la pantalla).
  const knownIdsRef = useRef<Set<string> | null>(null)
  const [arrivedAt, setArrivedAt] = useState<Record<string, number>>({})
  // Sonido de alerta al llegar tickets nuevos. Ref (no state) para no recrear
  // `load` ni su intervalo cada vez que se silencia/activa.
  const [muted, setMuted] = useState(() => localStorage.getItem(SOUND_MUTED_KEY) === '1')
  const mutedRef = useRef(muted)
  useEffect(() => { mutedRef.current = muted }, [muted])
  const toggleMuted = () => {
    setMuted(current => {
      const next = !current
      localStorage.setItem(SOUND_MUTED_KEY, next ? '1' : '0')
      return next
    })
  }
  // Música de fondo en bucle, con su propio botón -- independiente del mute de
  // alertas, para poder quitar la música sin perder el aviso de tickets. El
  // navegador puede bloquear el autoplay con audio hasta el primer gesto del
  // usuario, igual que playSound().
  const [musicMuted, setMusicMuted] = useState(() => localStorage.getItem(MUSIC_MUTED_KEY) === '1')
  const musicRef = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    const audio = musicRef.current
    if (!audio) return
    audio.muted = musicMuted
    audio.volume = 0.35
    void audio.play().catch(() => {})
  }, [musicMuted])
  const toggleMusicMuted = () => {
    setMusicMuted(current => {
      const next = !current
      localStorage.setItem(MUSIC_MUTED_KEY, next ? '1' : '0')
      return next
    })
  }
  // /pantalla?ligero -- para TVs o mini PCs modestos: sin glifos, sin
  // desenfoque y sin resplandor en la línea neón (lo que más cuesta por
  // cuadro). Por URL para poder dejarlo guardado como marcador en la TV.
  const [params, setParams] = useSearchParams()
  const light = params.has('ligero')
  // El botón y la URL son lo mismo: alternar actualiza ?ligero, así el
  // marcador guardado en la TV y el botón nunca se contradicen.
  const toggleLight = () => {
    const next = new URLSearchParams(params)
    if (light) next.delete('ligero')
    else next.set('ligero', '')
    setParams(next, { replace: true })
  }
  useWakeLock()
  useForceDarkTheme()
  useReloadOnNewVersion()

  // Si falla una actualización se conservan los datos anteriores (mejor que una
  // pantalla vacía) pero se avisa -- ver `stale` abajo.
  const load = useCallback(async () => {
    try {
      const data = await source()
      const known = knownIdsRef.current
      const freshTickets = known ? data.tickets.filter(ticket => !known.has(ticket.id)) : []
      const seenAt = Date.now()
      // Se poda en cada actualización: la pantalla corre días enteros y esto no
      // debe crecer sin límite.
      setArrivedAt(current => {
        const next = Object.fromEntries(Object.entries(current).filter(([, at]) => seenAt - at < NEW_MS))
        for (const ticket of freshTickets) next[ticket.id] = seenAt
        return next
      })
      if (freshTickets.length > 0 && !mutedRef.current) {
        playSound(freshTickets.some(ticket => ticket.priority === 'urgent') ? SOUND_URGENT : SOUND_NEW)
      }
      knownIdsRef.current = new Set(data.tickets.map(ticket => ticket.id))
      setTickets(data.tickets)
      setSettings(data.settings)
      setTriageCount(data.triageCount)
      setLastUpdated(Date.now())
      setNow(Date.now())
      setRefreshError('')
    } catch (caught) {
      setRefreshError(caught instanceof Error ? caught.message : 'No fue posible actualizar')
    }
  }, [source])

  // Además del intervalo (respaldo si el canal se cae), los cambios llegan al momento.
  useLiveRefresh('wallboard', LIVE_WALLBOARD_SOURCES, () => void load())

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- carga inicial + actualización periódica
    void load()
    const refresh = window.setInterval(() => void load(), REFRESH_MS)
    const clock = window.setInterval(() => setNow(Date.now()), CLOCK_MS)
    const onVisible = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onVisible)
    return () => {
      window.clearInterval(refresh)
      window.clearInterval(clock)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onVisible)
    }
  }, [load])

  const rows = useMemo(() => (tickets ? wallboardRows(tickets, settings, now) : []), [tickets, settings, now])
  const hasRows = rows.length > 0
  const metrics = useMemo(() => {
    const active = (tickets ?? []).filter(ticket => ACTIVE_TICKET_STATUSES.includes(ticket.status))
    return {
      active: active.length,
      urgent: active.filter(ticket => ticket.priority === 'urgent').length,
      unassigned: active.filter(ticket => !ticket.assignee_user_id).length,
      waiting: active.filter(ticket => ticket.status === 'waiting_customer').length,
    }
  }, [tickets])

  // Cuántas filas caben: se mide la fila real (su alto depende del tamaño de
  // la pantalla) contra el espacio disponible, y se recalcula al redimensionar.
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const measure = () => {
      const row = list.querySelector<HTMLElement>('.wallboard-row')
      if (!row) return
      const gap = parseFloat(getComputedStyle(list).rowGap) || 0
      const fits = Math.floor((list.clientHeight + gap) / (row.getBoundingClientRect().height + gap))
      setPageSize(current => (Math.max(1, fits) === current ? current : Math.max(1, fits)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    return () => observer.disconnect()
  }, [hasRows])

  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize))
  const currentPage = page % pageCount
  const visible = rows.slice(currentPage * pageSize, currentPage * pageSize + pageSize)

  useEffect(() => {
    if (pageCount <= 1) return
    const rotate = window.setInterval(() => setPage(current => (current + 1) % pageCount), PAGE_MS)
    return () => window.clearInterval(rotate)
  }, [pageCount])

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  // En pantalla completa, sin mover el mouse unos segundos se esconden el
  // cursor y los botones: en una TV solo estorban.
  useEffect(() => {
    if (!fullscreen) return
    let timer = window.setTimeout(() => setIdle(true), IDLE_MS)
    const wake = () => {
      setIdle(false)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setIdle(true), IDLE_MS)
    }
    window.addEventListener('mousemove', wake)
    window.addEventListener('keydown', wake)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('mousemove', wake)
      window.removeEventListener('keydown', wake)
      setIdle(false)
    }
  }, [fullscreen])

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void document.documentElement.requestFullscreen().catch(() => {})
  }

  const stale = lastUpdated === null ? Boolean(refreshError) : now - lastUpdated > STALE_MS
  const updatedLabel = lastUpdated === null
    ? (refreshError ? 'Sin conexión' : 'Cargando…')
    : `${stale ? 'Sin actualizar' : 'Actualizado'} ${relativeSeconds(now - lastUpdated)}`
  const clock = new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit' }).format(now)

  return <div className={`wallboard${idle ? ' is-idle' : ''}${light ? ' is-light' : ''}`}>
    <audio ref={musicRef} src={BACKGROUND_MUSIC} loop autoPlay aria-hidden="true" />
    <Backdrop light={light} />
    <header className="wallboard-header">
      <div className="wallboard-title">
        <img src="/logo.png" alt="Tik" />
        <h1>{member ? `${AREA_LABELS[member.area]} Team` : ''}</h1>
      </div>
      <div className="wallboard-status">
        <span className={`wallboard-updated${stale ? ' is-stale' : ''}`}><span className="wallboard-live" aria-hidden="true" />{updatedLabel}</span>
        <time>{clock}</time>
        <div className="wallboard-controls">
          <button type="button" className={`icon-button${muted ? ' is-active' : ''}`} onClick={toggleMuted} aria-pressed={muted} title={muted ? 'Activar sonido al llegar tickets' : 'Silenciar sonido al llegar tickets'}>{muted ? <VolumeX size={20} /> : <Volume2 size={20} />}</button>
          <button type="button" className={`icon-button${musicMuted ? ' is-active' : ''}`} onClick={toggleMusicMuted} aria-pressed={musicMuted} title={musicMuted ? 'Activar música de fondo' : 'Silenciar música de fondo'}><Music2 size={20} /></button>
          <button type="button" className={`icon-button${light ? ' is-active' : ''}`} onClick={toggleLight} aria-pressed={light} title={light ? 'Volver a los efectos completos' : 'Modo ligero: sin topografía, desenfoque ni resplandor (para equipos modestos)'}><Feather size={20} /></button>
          <button type="button" className="icon-button" onClick={toggleFullscreen} title={fullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}>{fullscreen ? <Minimize size={20} /> : <Maximize size={20} />}</button>
          {canExit && <Link className="icon-button" to="/tickets" title="Salir del modo pantalla"><X size={20} /></Link>}
        </div>
      </div>
    </header>

    {stale && <div className="wallboard-stale" role="alert"><AlertTriangle size={22} /> Esta pantalla no se ha podido actualizar{lastUpdated ? ` desde hace ${relativeSeconds(now - lastUpdated).replace('hace ', '')}` : ''}. Los datos pueden no estar al día.</div>}

    <section className="wallboard-metrics">
      <Metric label="Activos" value={metrics.active} />
      <Metric label="Urgentes" value={metrics.urgent} tone={metrics.urgent ? 'red' : undefined} />
      <Metric label="Sin asignar" value={metrics.unassigned} tone={metrics.unassigned ? 'amber' : undefined} />
      <Metric label="Esperando cliente" value={metrics.waiting} />
      <Metric label="Por clasificar" value={triageCount} tone={triageCount ? 'amber' : undefined} />
    </section>

    <ActivityTicker variant="wallboard" />

    {tickets !== null && rows.length === 0
      ? <div className="wallboard-empty"><Inbox size={56} /><p>Sin tickets activos</p></div>
      : <ol className="wallboard-list" ref={listRef}>
        {visible.map(({ ticket, level, scheduledOverdue }, index) => {
          // --i escalona la entrada: al cambiar de página las filas se montan de
          // nuevo (otra key) y entran una tras otra, de arriba hacia abajo.
          const assignee = ticket.assignee?.display_name || ticket.assignee?.email
          const isNew = ticket.id in arrivedAt && now - arrivedAt[ticket.id] < NEW_MS
          const isUrgent = ticket.priority === 'urgent'
          const ageColor = level ? ticketAgeColor(level, settings) : null
          const logo = clientLogoUrl(ticket.client?.logo_path)
          // Color de la fila (línea neón que recorre el borde): lo más
          // importante gana -- urgente > recién llegado > semáforo > estado.
          const rowColor = isUrgent ? 'rgb(var(--c-danger))'
            : isNew ? 'rgb(var(--c-accent))'
              : ageColor ?? statusColor(scheduledOverdue ? 'scheduled' : ticket.status)
          const style = { '--i': index, '--row-color': rowColor, ...(ageColor ? { '--age-color': ageColor } : {}) } as CSSProperties
          return <li key={ticket.id} className={`wallboard-row${level ? ` age-${level}` : ''}${isUrgent ? ' is-urgent' : ''}${isNew ? ' is-new' : ''}`} style={style}>
            {/* Contorno SVG del mismo borde redondeado: el trazo recorre el
                perímetro a velocidad constante (pathLength normaliza). Un
                degradado circular girando se vería mal en filas tan anchas. */}
            <svg className="wallboard-trace" aria-hidden="true"><rect pathLength="100" /></svg>
            <span className="wallboard-folio">
              <span className="wallboard-folio-line">
                <span className="folio">{ticketFolio(ticket.ticket_number)}</span>
                {logo && <span className="wallboard-logo" aria-hidden="true"><img src={logo} alt="" draggable={false} /></span>}
              </span>
              {isUrgent ? <span className="pill priority-urgent">Urgente</span> : isNew && <span className="pill wallboard-new-badge">Nuevo</span>}
            </span>
            <div className="wallboard-subject">
              <strong title={ticket.subject}>{ticket.subject}</strong>
              <span>{ticket.client?.name ?? 'Cliente no disponible'}</span>
            </div>
            <span className={`wallboard-assignee${assignee ? '' : ' is-empty'}`}><UserRound size={18} />{assignee ?? 'Sin asignar'}</span>
            <span className="wallboard-badges">
              {scheduledOverdue ? <span className="pill status-scheduled"><CalendarClock size={13} /> Agendado vencido</span> : <StatusBadge status={ticket.status} />}
            </span>
            {isTicketAgePaused(ticket.status)
              ? <span className="wallboard-age" title="Esperando respuesta del cliente: el tiempo no cuenta"><PauseCircle size={18} />En pausa</span>
              : <span className="wallboard-age"><Clock3 size={18} />{formatTicketAge(ticketAgeMinutes(ticket.status_changed_at, now))}</span>}
          </li>
        })}
      </ol>}

    <footer className="wallboard-footer">
      {/* Siempre avanzando: con varias páginas, cuánto falta para la siguiente;
          si todo cabe en una, cuánto falta para la siguiente actualización.
          La key reinicia la barra en cada ciclo. */}
      <div className={`wallboard-progress${stale ? ' is-stale' : ''}`} aria-hidden="true">
        <span
          key={pageCount > 1 ? `page-${currentPage}-${pageCount}` : `refresh-${lastUpdated}`}
          style={{ animationDuration: `${pageCount > 1 ? PAGE_MS : REFRESH_MS}ms` }}
        />
      </div>
      {pageCount > 1 && <div className="wallboard-pages" aria-label={`Página ${currentPage + 1} de ${pageCount}`}>
        {Array.from({ length: pageCount }, (_, index) => <span key={index} className={index === currentPage ? 'is-current' : undefined} />)}
        <span className="wallboard-pages-label">{currentPage + 1} de {pageCount}</span>
      </div>}
    </footer>

  </div>
}

function Metric({ label, value, tone }: { label: string; value: number; tone?: 'red' | 'amber' }) {
  // key={value}: el número se vuelve a montar cuando cambia y hace un "pop"
  // (CSS) -- así se nota de lejos que algo subió o bajó.
  return <div className={`wallboard-metric${tone ? ` tone-${tone}` : ''}`}><strong key={value}>{value}</strong><span>{label}</span></div>
}

function relativeSeconds(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `hace ${Math.max(seconds, 1)} s`
  const minutes = Math.round(seconds / 60)
  return minutes < 60 ? `hace ${minutes} min` : `hace ${Math.round(minutes / 60)} h`
}
