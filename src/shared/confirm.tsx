/* oxlint-disable react/only-export-components -- el provider y su hook viven juntos a propósito */
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, HelpCircle } from 'lucide-react'
import { Modal } from './ui/Modal'

// Reemplazo de window.confirm(): el aviso nativo del navegador ("localhost:5173
// dice…") no se puede estilizar, rompe el tema oscuro y se ve ajeno a la app.
// useConfirm() conserva la misma forma de usarse -- `if (!(await confirm(...))) return`
// -- para que cambiar un window.confirm por esto sea una línea.

export type ConfirmOptions = {
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
  // 'danger' para acciones que borran o descartan algo: botón rojo y el foco
  // inicial en Cancelar, para que un Enter distraído no confirme por accidente.
  tone?: 'danger' | 'default'
}

type PendingConfirm = ConfirmOptions & { resolve: (confirmed: boolean) => void }

const ConfirmContext = createContext<((options: ConfirmOptions) => Promise<boolean>) | null>(null)

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<PendingConfirm | null>(null)
  // Copia en ref para que `close` sea estable (el diálogo lo usa como
  // dependencia de su efecto de foco/teclado y no debe reiniciarse en cada render).
  const pendingRef = useRef<PendingConfirm | null>(null)

  const confirm = useCallback((options: ConfirmOptions) => new Promise<boolean>(resolve => {
    pendingRef.current?.resolve(false) // si había otro abierto, cuenta como cancelado
    const next = { ...options, resolve }
    pendingRef.current = next
    setPending(next)
  }), [])

  const close = useCallback((confirmed: boolean) => {
    pendingRef.current?.resolve(confirmed)
    pendingRef.current = null
    setPending(null)
  }, [])

  return <ConfirmContext.Provider value={confirm}>
    {children}
    {pending && <ConfirmDialog options={pending} onClose={close} />}
  </ConfirmContext.Provider>
}

export function useConfirm() {
  const confirm = useContext(ConfirmContext)
  if (!confirm) throw new Error('useConfirm debe usarse dentro de <ConfirmProvider>')
  return confirm
}

function ConfirmDialog({ options, onClose }: { options: ConfirmOptions; onClose: (confirmed: boolean) => void }) {
  const { title, message, confirmLabel = 'Confirmar', cancelLabel = 'Cancelar', tone = 'default' } = options
  const danger = tone === 'danger'

  // Modal ya da la trampa de foco, Escape y el regreso del foco al cerrar.
  // El foco inicial va a Cancelar en acciones destructivas (autoFocus).
  return <Modal
    size="sm"
    role="alertdialog"
    layer="top"
    title={title}
    subtitle={message}
    icon={<span className={`inline-flex h-8 w-8 items-center justify-center rounded-full ${danger ? 'bg-danger/15 text-danger' : 'bg-accent/15 text-accent'}`}>{danger ? <AlertTriangle size={16} /> : <HelpCircle size={16} />}</span>}
    onClose={() => onClose(false)}
    footer={<>
      <button type="button" className="btn" autoFocus={danger} onClick={() => onClose(false)}>{cancelLabel}</button>
      <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} autoFocus={!danger} onClick={() => onClose(true)}>{confirmLabel}</button>
    </>}
  />
}
