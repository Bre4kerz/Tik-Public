import { useEffect, useRef, useState } from 'react'
import { BarChart3, ChevronDown, Contact, Fingerprint, LogOut, Moon, Palette, PanelLeft, Plus, Search, Server, Settings, Shield, Sun, Ticket, UserCheck, X, type LucideIcon } from 'lucide-react'
import { Link, NavLink, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { AREA_LABELS } from '../features/tickets/types'
import { useTheme } from './ui'
import BoringButton from './BoringButton'
import { StarButton } from './ui/StarButton'
import { useMyAssignments } from '../features/tickets/useMyAssignments'
import { AssignmentToast } from '../features/tickets/components/AssignmentToast'
import PasskeysModal from '../features/auth/PasskeysModal'

const DESKTOP_QUERY = '(min-width: 1024px)'

type NavItem = { to: string; label: string; icon: LucideIcon; end?: boolean; badge?: number | null }

const SUPPORT_NAV: NavItem[] = [
  { to: '/tickets', label: 'Tickets', icon: Ticket, end: true },
  { to: '/mis-tickets', label: 'Mis tickets', icon: UserCheck },
  { to: '/tickets/new', label: 'Nuevo ticket', icon: Plus },
  { to: '/analytics', label: 'Indicadores', icon: BarChart3 },
]

const ACCESS_NAV: NavItem = { to: '/access', label: 'Accesos', icon: Shield }
const ADMIN_NAV: NavItem[] = [
  { to: '/settings/contacts', label: 'Contactos', icon: Contact },
  { to: '/settings/ticket-colors', label: 'Colores por tiempo', icon: Palette },
  { to: '/settings/ignored-senders', label: 'Remitentes ignorados', icon: Settings },
]

/** El atajo de búsqueda no se dispara mientras se escribe en un campo. */
function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

function NavSection({ title, items, onNavigate }: { title: string; items: NavItem[]; onNavigate?: () => void }) {
  return (
    <div>
      <p className="px-4 pb-1 pt-3 text-xs font-medium text-muted">{title}</p>
      <ul className="space-y-0.5 px-2">
        {items.map(({ to, label, icon: Icon, end, badge }) => (
          <li key={to}>
            <NavLink
              to={to}
              end={end}
              onClick={onNavigate}
              className={({ isActive }) => `flex items-center gap-2.5 rounded-control px-2.5 py-2 text-sm font-medium no-underline transition-colors ${isActive ? 'bg-accent/15 text-fg' : 'text-muted hover:bg-raised hover:text-fg'}`}
            >
              {({ isActive }) => <>
                <Icon size={16} className={isActive ? 'text-accent' : ''} aria-hidden="true" />
                {label}
                {Boolean(badge) && <span className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-orange/20 px-1.5 text-[11px] font-semibold tabular-nums text-orange" aria-label={`${badge} en curso`}>{badge}</span>}
              </>}
            </NavLink>
          </li>
        ))}
      </ul>
    </div>
  )
}

function RailNav({ isSupervisor, isSuperadmin, myCount, onNavigate }: { isSupervisor: boolean; isSuperadmin: boolean; myCount: number | null; onNavigate?: () => void }) {
  const supportItems = SUPPORT_NAV.map(item => item.to === '/mis-tickets' ? { ...item, badge: myCount } : item)
  return (
    <nav aria-label="Navegación principal" className="py-2">
      <NavSection title="Soporte" items={supportItems} onNavigate={onNavigate} />
      {(isSupervisor || isSuperadmin) && <NavSection title="Administración" items={[...(isSuperadmin ? [ACCESS_NAV] : []), ...(isSupervisor ? ADMIN_NAV : [])]} onNavigate={onNavigate} />}
    </nav>
  )
}

/**
 * Búsqueda de la barra (atajo S o /). Escribe en ?q= de la cola: en /tickets
 * filtra en vivo; desde otra página, Enter lleva a la cola ya filtrada.
 */
function HeaderSearch() {
  const inputRef = useRef<HTMLInputElement>(null)
  const location = useLocation()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const onQueue = location.pathname === '/tickets'
  const [draft, setDraft] = useState('')
  const value = onQueue ? params.get('q') ?? '' : draft

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' && event.key.toLowerCase() !== 's') return
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
      if (isTypingTarget(event.target) || document.querySelector('[aria-modal="true"]')) return
      event.preventDefault()
      inputRef.current?.focus()
      inputRef.current?.select()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  const update = (next: string) => {
    if (!onQueue) { setDraft(next); return }
    const nextParams = new URLSearchParams(params)
    if (next) nextParams.set('q', next)
    else nextParams.delete('q')
    setParams(nextParams, { replace: true })
  }

  const submit = () => {
    if (onQueue) return
    const query = draft.trim()
    navigate(query ? `/tickets?q=${encodeURIComponent(query)}` : '/tickets')
    setDraft('')
  }

  return (
    <form role="search" className="order-last w-full basis-full sm:order-none sm:mx-auto sm:max-w-xl sm:basis-auto sm:flex-1" onSubmit={event => { event.preventDefault(); submit() }}>
      <label className="field-box bg-surface/40">
        <Search size={15} className="shrink-0 text-muted" aria-hidden="true" />
        <input
          ref={inputRef}
          aria-label="Buscar tickets"
          aria-keyshortcuts="S /"
          value={value}
          onChange={event => update(event.target.value)}
          onKeyDown={event => { if (event.key === 'Escape') { update(''); event.currentTarget.blur() } }}
          placeholder="Buscar folio, asunto, cliente o contacto"
          className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none"
        />
        {value
          ? <button type="button" className="btn-icon -mr-2 h-7 w-7" aria-label="Limpiar búsqueda" onClick={() => { update(''); inputRef.current?.focus() }}><X size={14} /></button>
          : <kbd className="hidden rounded-control border border-line px-1.5 font-mono text-[11px] text-muted sm:inline" title="Atajo: S" aria-hidden="true">S</kbd>}
      </label>
    </form>
  )
}

function UserMenu() {
  const { member, signOut, isSuperadmin } = useAuth()
  const [open, setOpen] = useState(false)
  const [passkeysOpen, setPasskeysOpen] = useState(false)
  const wrapperRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const name = member?.display_name || member?.email || ''

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); triggerRef.current?.focus() }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={wrapperRef} className="relative">
      <button ref={triggerRef} type="button" className="btn btn-ghost px-2" aria-expanded={open} aria-controls="user-menu" onClick={() => setOpen(value => !value)}>
        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-raised text-[11px] font-semibold text-fg" aria-hidden="true">
          {(name || '?').charAt(0).toUpperCase()}
        </span>
        <span className="sr-only">Menú de usuario</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        // Panel desplegable simple (botón + aria-expanded), sin roles de menú: no hay navegación con flechas.
        <div id="user-menu" className="menu menu-enter absolute right-0 top-full z-40 mt-1 w-64">
          <div className="px-2.5 py-2">
            <p className="truncate text-[13px] font-medium text-fg">{name}</p>
            <p className="text-xs text-muted">{isSuperadmin ? 'Superadmin' : member?.role === 'supervisor' ? 'Supervisor' : member?.role === 'viewer' ? 'Pantalla' : 'Agente'}</p>
          </div>
          <div className="my-1 border-t border-line" />
          <button type="button" className="menu-item" onClick={() => { setOpen(false); setPasskeysOpen(true) }}>
            <Fingerprint size={15} aria-hidden="true" /> Passkeys
          </button>
          <BoringButton />
          <button type="button" className="menu-item text-danger" onClick={() => void signOut()}>
            <LogOut size={15} aria-hidden="true" /> Cerrar sesión
          </button>
        </div>
      )}
      {passkeysOpen && <PasskeysModal onClose={() => setPasskeysOpen(false)} />}
    </div>
  )
}

export function AppShell() {
  const { member, user, isSuperadmin } = useAuth()
  const assignments = useMyAssignments(user?.id)
  const [theme, toggleTheme] = useTheme()
  const [railOpen, setRailOpen] = useState(false)
  const [isDesktop, setIsDesktop] = useState(() => typeof window !== 'undefined' && window.matchMedia(DESKTOP_QUERY).matches)
  const drawerRef = useRef<HTMLDivElement>(null)
  const isSupervisor = member?.role === 'supervisor'
  const drawerOpen = railOpen && !isDesktop

  useEffect(() => {
    const query = window.matchMedia(DESKTOP_QUERY)
    const onChange = () => setIsDesktop(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  // Al pasar a escritorio el riel ya es fijo: el cajón no debe reaparecer al volver a achicar.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- sincroniza con el cambio de tamaño
    if (isDesktop) setRailOpen(false)
  }, [isDesktop])

  // Cajón móvil: foco dentro al abrir, Tab atrapado, Escape cierra y el foco regresa al botón que lo abrió.
  useEffect(() => {
    if (!drawerOpen) return
    const opener = document.activeElement as HTMLElement | null
    const drawer = drawerRef.current
    drawer?.querySelector<HTMLElement>('nav a')?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setRailOpen(false); return }
      if (event.key !== 'Tab' || !drawer) return
      const focusable = Array.from(drawer.querySelectorAll<HTMLElement>('a[href], button:not([disabled])'))
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const active = document.activeElement
      if (event.shiftKey && (active === first || !drawer.contains(active))) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && (active === last || !drawer.contains(active))) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      if (opener?.isConnected) opener.focus()
    }
  }, [drawerOpen])

  const closeRail = () => setRailOpen(false)

  return (
    <div className="min-h-screen w-full min-w-0 text-fg">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-control focus:bg-accent focus:px-3 focus:py-2 focus:text-on-accent">Saltar al contenido</a>

      <header className="glass-bar sticky top-0 z-30 border-b border-line/60">
        <div className="flex min-h-14 flex-wrap items-center gap-x-2 gap-y-2 sm:gap-x-3 px-3 py-2.5 sm:flex-nowrap sm:py-0 md:px-5">
          <button type="button" className="btn-icon lg:hidden" aria-label="Abrir menú principal" aria-expanded={drawerOpen} onClick={() => setRailOpen(true)}>
            <PanelLeft size={18} />
          </button>
          <Link to="/tickets" className="flex shrink-0 items-center gap-2.5 no-underline" aria-label="Ir a la cola de tickets">
            <img className="app-logo h-5 w-auto sm:h-6 md:h-7" src="/logo.png" alt="Tik" />
            <span className="hidden text-sm text-muted xl:inline">{member ? AREA_LABELS[member.area] : ''}</span>
          </Link>
          <HeaderSearch />
          <div className="ml-auto flex shrink-0 items-center gap-1 sm:ml-0">
            <StarButton as={Link} to="/tickets/new" variant="primary" aria-label="Nuevo ticket"><Plus size={15} aria-hidden="true" /><span className="hidden md:inline">Nuevo ticket</span></StarButton>
            <a href={import.meta.env.VITE_DS_URL || 'https://ds.example.com'} target="_blank" rel="noopener noreferrer" className="btn btn-ghost" title="Abrir DS"><Server size={15} aria-hidden="true" /><span className="hidden md:inline">DS</span></a>
            <button type="button" className="btn-icon" aria-label={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'} title={theme === 'dark' ? 'Tema claro' : 'Tema oscuro'} onClick={toggleTheme}>
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <UserMenu />
          </div>
        </div>
      </header>

      <aside className="glass-bar fixed bottom-0 left-0 top-14 z-20 hidden w-[272px] overflow-y-auto border-r border-line/60 lg:block">
        <RailNav isSupervisor={isSupervisor} isSuperadmin={isSuperadmin} myCount={assignments.count} />
      </aside>

      {drawerOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="modal-backdrop absolute inset-0 bg-scrim" onClick={closeRail} aria-hidden="true" />
          <div ref={drawerRef} role="dialog" aria-modal="true" aria-label="Menú principal" className="modal-surface glass-strong absolute inset-y-0 left-0 flex w-[min(320px,88vw)] flex-col">
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4">
              <img className="app-logo h-6 w-auto" src="/logo.png" alt="Tik" />
              <button type="button" className="btn-icon -mr-2" aria-label="Cerrar menú principal" onClick={closeRail}><X size={16} /></button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <RailNav isSupervisor={isSupervisor} isSuperadmin={isSuperadmin} myCount={assignments.count} onNavigate={closeRail} />
            </div>
          </div>
        </div>
      )}

      <div className="lg:pl-[272px]">
        <main id="main" tabIndex={-1} className="relative mx-auto min-w-0 max-w-[1440px] px-4 py-6 outline-none md:px-9 md:py-9">
          {/* Una hoja de vidrio para toda la página, igual que DS. Va como capa aparte: si envolviera
              el contenido, su backdrop-filter descolocaría los diálogos fixed de adentro. */}
          <div className="panel pointer-events-none absolute inset-1.5 md:inset-4" aria-hidden="true" />
          <div className="relative"><Outlet /></div>
        </main>
      </div>

      {assignments.alert && <AssignmentToast key={assignments.alert.ticketId} alert={assignments.alert} onDismiss={assignments.dismiss} />}
    </div>
  )
}
