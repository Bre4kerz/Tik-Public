import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

const SIZES = {
  sm: 'max-w-sm',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
} as const

type ModalProps = {
  title: ReactNode
  subtitle?: ReactNode
  icon?: ReactNode
  size?: keyof typeof SIZES
  onClose: () => void
  children?: ReactNode
  footer?: ReactNode
  /** Diálogos apilados (una confirmación sobre otro modal) van una capa arriba. */
  layer?: 'base' | 'top'
  /** Los formularios pasan false para que un clic afuera no descarte lo escrito. */
  closeOnBackdrop?: boolean
  /** Rol ARIA del diálogo: `alertdialog` para confirmaciones. */
  role?: 'dialog' | 'alertdialog'
  bodyClassName?: string
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

// Mientras haya un diálogo abierto, la app de atrás queda inerte y sin scroll.
let openDialogs = 0
function lockApp() {
  openDialogs += 1
  if (openDialogs === 1) {
    document.getElementById('root')?.setAttribute('inert', '')
    document.body.style.overflow = 'hidden'
  }
}
function unlockApp() {
  openDialogs = Math.max(0, openDialogs - 1)
  if (openDialogs === 0) {
    document.getElementById('root')?.removeAttribute('inert')
    document.body.style.overflow = ''
  }
}

/** Diálogo modal de vidrio (mismo componente que DS): trampa de foco, Escape, app de atrás inerte. */
export function Modal({
  title,
  subtitle,
  icon,
  size = 'md',
  onClose,
  children,
  footer,
  layer = 'base',
  closeOnBackdrop = true,
  role = 'dialog',
  bodyClassName = 'p-5',
}: ModalProps) {
  const titleId = useId()
  const subtitleId = useId()
  const surfaceRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose })
  // Se captura en el primer render, antes de que un autoFocus interno mueva el foco.
  const [returnFocusTo] = useState(() => document.activeElement as HTMLElement | null)
  // Lo que quedó enfocado dentro (p. ej. autoFocus en Cancelar). En StrictMode el efecto
  // corre dos veces y la limpieza intermedia devuelve el foco al que abrió el diálogo:
  // al volver a correr se restaura este, no la superficie.
  const initialFocusRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const surface = surfaceRef.current
    lockApp()
    if (surface) {
      if (surface.contains(document.activeElement) && document.activeElement !== surface) {
        initialFocusRef.current = document.activeElement as HTMLElement
      } else {
        const initial = initialFocusRef.current
        ;(initial?.isConnected && surface.contains(initial) ? initial : surface).focus()
      }
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (!surface) return
      // Con diálogos apilados solo responde el de hasta arriba.
      const dialogs = document.querySelectorAll('[data-modal-surface]')
      if (dialogs[dialogs.length - 1] !== surface) return
      if (event.key === 'Escape') {
        event.stopPropagation()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const focusable = Array.from(surface.querySelectorAll<HTMLElement>(FOCUSABLE))
      if (focusable.length === 0) {
        event.preventDefault()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const active = document.activeElement
      const outside = !surface.contains(active) || active === surface
      if (event.shiftKey && (outside || active === first)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (outside || active === last)) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      unlockApp()
      const target = returnFocusTo?.isConnected ? returnFocusTo : document.getElementById('main')
      target?.focus?.()
    }
  }, [returnFocusTo])

  return createPortal(
    <div
      className={`modal-backdrop fixed inset-0 flex items-center justify-center bg-scrim p-4 ${layer === 'top' ? 'z-[60]' : 'z-50'}`}
      onMouseDown={event => { if (closeOnBackdrop && event.target === event.currentTarget) onClose() }}
    >
      <div
        ref={surfaceRef}
        data-modal-surface
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle ? subtitleId : undefined}
        tabIndex={-1}
        className={`modal-surface glass-strong flex max-h-[88dvh] w-full ${SIZES[size]} flex-col rounded-panel text-fg outline-none`}
      >
        <header className={`flex shrink-0 items-start justify-between gap-4 px-5 py-4 ${children != null ? 'border-b border-line' : ''}`}>
          <div className="flex min-w-0 items-start gap-3">
            {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
            <div className="min-w-0">
              <h2 id={titleId} className="text-base font-semibold leading-snug text-fg">{title}</h2>
              {subtitle && <p id={subtitleId} className="mt-0.5 text-xs text-muted [overflow-wrap:anywhere]">{subtitle}</p>}
            </div>
          </div>
          <button type="button" onClick={onClose} className="btn-icon -mr-2 -mt-1" aria-label="Cerrar">
            <X size={16} />
          </button>
        </header>
        {children != null && <div className={`min-h-0 flex-1 overflow-y-auto ${bodyClassName}`}>{children}</div>}
        {footer && (
          <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  )
}
