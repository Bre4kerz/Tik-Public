import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

/** Encabezado de página (patrón de DS): título, descripción y acciones a la derecha. */
export function PageHeader({ title, description, actions, before }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; before?: ReactNode }) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {before}
        <h1 className="text-[28px] font-semibold leading-tight tracking-tight text-fg">{title}</h1>
        {description && <p className="mt-1 max-w-[70ch] text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

/** Encabezado de un panel: icono, título, subtítulo y acciones, separado por una línea. */
export function PanelHeader({ icon: Icon, title, description, actions, id }: { icon?: LucideIcon; title: ReactNode; description?: ReactNode; actions?: ReactNode; id?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
      <div className="flex min-w-0 items-start gap-2.5">
        {Icon && <Icon size={17} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />}
        <div className="min-w-0">
          <h2 id={id} className="text-[14px] font-semibold text-fg">{title}</h2>
          {description && <p className="text-xs text-muted">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}
