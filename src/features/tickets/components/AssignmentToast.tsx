import { useEffect } from 'react'
import { UserRoundPlus, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { AssignmentAlert } from '../api'
import { ticketFolio } from '../types'
import './activityTicker.css'

const VISIBLE_MS = 10_000 // igual que la animación de .activity-toast.is-floating

/** Aviso flotante "Federico te asignó TIK-000177", en cualquier pantalla de Tik. Mismo estilo que el aviso del banner de actividad. */
export function AssignmentToast({ alert, onDismiss }: { alert: AssignmentAlert; onDismiss: () => void }) {
  useEffect(() => {
    const hide = window.setTimeout(onDismiss, VISIBLE_MS)
    return () => window.clearTimeout(hide)
  }, [alert, onDismiss])

  return (
    <div className="activity-toast is-floating kind-assigned" role="status">
      <span className="activity-toast-icon"><UserRoundPlus aria-hidden="true" /></span>
      <div className="activity-toast-body">
        <p className="activity-toast-when">Nuevo ticket asignado</p>
        <p className="activity-toast-text">
          <Link to={`/tickets/${alert.ticketId}`} onClick={onDismiss}>
            {alert.actorName ? <><strong>{alert.actorName}</strong> te asignó </> : 'Te asignaron '}
            <strong>{ticketFolio(alert.ticketNumber)}</strong>
            {alert.clientName && <> de <strong>{alert.clientName}</strong></>}
          </Link>
        </p>
        <p className="activity-toast-note">{alert.subject}</p>
      </div>
      <button type="button" className="activity-toast-close" onClick={onDismiss} aria-label="Cerrar aviso"><X size={14} /></button>
    </div>
  )
}
