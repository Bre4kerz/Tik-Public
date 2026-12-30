import { useMemo, useState } from 'react'
import { Check, Download, FileText, LoaderCircle, Mail, NotebookPen, Send, Trash2 } from 'lucide-react'
import { splitQuotedReply } from '../mail/quotedReply'
import type { MessageDirection, TicketAttachment, TicketMessage } from '../types'
import { formatDate } from '../../../shared/ui'

function attachmentSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

const KIND: Record<MessageDirection, { label: string; icon: typeof Mail; card: string; chip: string }> = {
  // Del cliente: a la izquierda, franja azul.
  inbound: { label: 'Correo del cliente', icon: Mail, card: 'self-start rounded-bl-sm border-l-4 border-l-accent bg-accent/[0.07]', chip: 'bg-accent/15 text-accent' },
  // Nuestra respuesta: a la derecha, franja verde azulada.
  outbound: { label: 'Respuesta al cliente', icon: Send, card: 'self-end rounded-br-sm border-r-4 border-r-teal bg-teal/[0.07]', chip: 'bg-teal/15 text-teal' },
  // Nota interna: centrada y más ancha, franja ámbar.
  internal: { label: 'Nota interna', icon: NotebookPen, card: 'self-center max-w-[94%] sm:max-w-[92%] border-l-4 border-l-warn bg-warn/[0.07]', chip: 'bg-warn/15 text-warn' },
}

export function MessageCard({
  message, attachments, onDownload, onOpenDraft, onConfirmDraft, onDeleteDraft, busy, downloadingId,
}: {
  message: TicketMessage
  attachments: TicketAttachment[]
  onDownload: (attachment: TicketAttachment) => void
  onOpenDraft: (message: TicketMessage) => void
  onConfirmDraft: (message: TicketMessage) => void
  onDeleteDraft: (message: TicketMessage) => void
  busy: boolean
  downloadingId: string | null
}) {
  const isDraft = message.direction === 'outbound' && message.delivery_status === 'draft'
  const [showQuoted, setShowQuoted] = useState(false)
  // Un correo de Outlook trae debajo del texto nuevo todo el hilo anterior
  // citado; mostrarlo completo en cada mensaje repite el mismo texto conforme
  // crece el hilo. Se muestra solo lo nuevo y el resto queda detrás de "Ver más".
  // Con clean_body (outlook-sync: sin firma, avisos ni hilo) se muestra ese texto y
  // el correo original completo queda detrás de "Ver correo completo".
  const { latest, quoted } = useMemo(
    () => (message.clean_body ? { latest: message.clean_body, quoted: message.body } : splitQuotedReply(message.body)),
    [message.body, message.clean_body],
  )
  const moreLabel = message.clean_body
    ? (showQuoted ? 'Ocultar correo completo' : 'Ver correo completo')
    : (showQuoted ? 'Ocultar hilo anterior' : 'Ver más (hilo anterior)')
  const kind = KIND[message.direction]
  const KindIcon = kind.icon

  return (
    <article className={`w-full max-w-[94%] rounded-panel border border-line px-4 py-3.5 shadow-panel sm:max-w-[80%] ${kind.card} ${isDraft ? 'border-dashed' : ''}`}>
      <header className="mb-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13px] font-medium text-fg">
          <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${kind.chip}`}><KindIcon size={13} aria-hidden="true" /></span>
          {kind.label}
          {/* Quién del equipo escribió: notas internas y respuestas que llegaron por Outlook. */}
          {message.direction !== 'inbound' && message.sender_email && <span className="truncate text-xs font-normal text-muted">{message.sender_email}</span>}
          {isDraft && <span className="pill text-warn">Borrador</span>}
          {message.delivery_status === 'manual_confirmed' && <span className="pill text-ok"><Check size={12} aria-hidden="true" />Envío confirmado</span>}
          {message.delivery_status === 'accepted' && <span className="pill text-ok"><Check size={12} aria-hidden="true" />Enviado por Outlook</span>}
        </div>
        <time className="data text-muted">{formatDate(message.occurred_at)}</time>
      </header>
      {message.subject && <p className="mb-2 text-[13px] font-medium text-fg/90">{message.subject}</p>}
      <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-fg/90 [overflow-wrap:anywhere]">{latest}</p>
      {quoted && (
        <div className="mt-2">
          <button type="button" className="text-xs font-medium text-muted underline hover:text-fg" aria-expanded={showQuoted} onClick={() => setShowQuoted(value => !value)}>
            {moreLabel}
          </button>
          {showQuoted && <p className="mt-2 whitespace-pre-wrap border-t border-dashed border-line pt-2 text-[13px] leading-relaxed text-muted [overflow-wrap:anywhere]">{quoted}</p>}
        </div>
      )}
      {attachments.length > 0 && (
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {attachments.map(attachment => {
            const isDownloading = downloadingId === attachment.id
            return (
              <button key={attachment.id} type="button" className="flex min-w-0 items-center gap-2 rounded-control border border-line bg-bg/40 px-2.5 py-2 text-left transition-colors hover:bg-raised disabled:opacity-60" disabled={isDownloading} onClick={() => onDownload(attachment)}>
                <FileText size={16} className="shrink-0 text-muted" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] text-fg">{attachment.original_filename}</span>
                  <span className="data block text-muted">{attachmentSize(attachment.size_bytes)}</span>
                </span>
                {isDownloading ? <LoaderCircle size={15} className="shrink-0 animate-spin text-muted" aria-label="Descargando" /> : <Download size={15} className="shrink-0 text-muted" aria-hidden="true" />}
              </button>
            )
          })}
        </div>
      )}
      {isDraft && (
        <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
          <button type="button" className="btn h-7 px-2 text-xs" disabled={busy} onClick={() => onOpenDraft(message)}><Mail size={14} /> Abrir en Outlook</button>
          <button type="button" className="btn btn-primary h-7 px-2 text-xs" disabled={busy} onClick={() => onConfirmDraft(message)}><Check size={14} /> Registrar como enviado</button>
          <button type="button" className="btn btn-ghost h-7 px-2 text-xs text-danger hover:text-danger" disabled={busy} onClick={() => onDeleteDraft(message)}><Trash2 size={14} /> Eliminar borrador</button>
        </div>
      )}
    </article>
  )
}
