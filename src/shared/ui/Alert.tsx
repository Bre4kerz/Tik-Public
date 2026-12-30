import type { ReactNode } from 'react'
import { X } from 'lucide-react'

export type AlertTone = 'danger' | 'warn' | 'ok' | 'info'

const TONES: Record<AlertTone, string> = {
  danger: 'border-danger/40 bg-danger/10 text-danger',
  warn: 'border-warn/40 bg-warn/10 text-warn',
  ok: 'border-ok/40 bg-ok/10 text-ok',
  info: 'border-accent/35 bg-accent/10 text-fg',
}

/** Aviso en línea (receta Notice de DS). Con `onDismiss` muestra la X para cerrarlo. */
export function Alert({ tone, children, onDismiss, className = '' }: { tone: AlertTone; children: ReactNode; onDismiss?: () => void; className?: string }) {
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={`flex items-start justify-between gap-3 rounded-control border px-3 py-2 text-[13px] ${TONES[tone]} ${className}`}>
      <div className="min-w-0 flex-1 py-0.5 [overflow-wrap:anywhere]">{children}</div>
      {onDismiss && (
        <button type="button" className="btn-icon -my-1 -mr-2 h-7 w-7 text-current hover:text-current" aria-label="Cerrar aviso" onClick={onDismiss}>
          <X size={15} />
        </button>
      )}
    </div>
  )
}
