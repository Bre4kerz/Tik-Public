import type { ReactNode } from 'react'
import { AlertCircle, Inbox, RefreshCw, type LucideIcon } from 'lucide-react'

export function LoadingScreen({ label = 'Cargando…' }: { label?: string }) {
  return (
    <div role="status" className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-sm text-muted">
      <span className="h-6 w-6 animate-spin rounded-full border-2 border-accent border-t-transparent" aria-hidden="true" />
      <span>{label}</span>
    </div>
  )
}

export function ErrorState({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="panel mx-auto my-6 w-full max-w-md px-6 py-10 text-center">
      <AlertCircle size={24} className="mx-auto mb-2 text-danger" aria-hidden="true" />
      <p className="text-sm font-medium text-fg">No se pudo completar la operación</p>
      <p className="mt-1 text-xs text-muted [overflow-wrap:anywhere]">{message}</p>
      {retry && <button type="button" className="btn mt-4" onClick={retry}><RefreshCw size={14} /> Reintentar</button>}
    </div>
  )
}

export function EmptyState({ title, description, icon: Icon = Inbox, action }: { title: string; description: string; icon?: LucideIcon; action?: ReactNode }) {
  return (
    <div className="px-4 py-14 text-center">
      <Icon size={24} className="mx-auto mb-2 text-muted" aria-hidden="true" />
      <p className="text-sm font-medium text-fg">{title}</p>
      <p className="mx-auto mt-1 max-w-[52ch] text-xs text-muted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

/** Bloque de carga (receta de DS). */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-panel bg-raised/60 ${className}`} aria-hidden="true" />
}
