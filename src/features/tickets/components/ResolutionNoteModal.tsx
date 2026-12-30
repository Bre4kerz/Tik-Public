import { useId, useRef, useState, type FormEvent } from 'react'
import { CheckCircle2, CircleSlash } from 'lucide-react'
import { Alert, Field, Modal, useAutosizeTextarea } from '../../../shared/ui'
import { RESOLUTION_NOTE_MIN } from '../types'

const COPY = {
  resolved: { title: (n: number) => n === 1 ? '¿Marcar como resuelto?' : `¿Marcar ${n} tickets como resueltos?`, submit: (n: number) => n === 1 ? 'Marcar resuelto' : `Marcar ${n} resueltos`, icon: CheckCircle2 },
  closed: { title: (n: number) => n === 1 ? '¿Cerrar este ticket?' : `¿Cerrar ${n} tickets?`, submit: (n: number) => n === 1 ? 'Cerrar ticket' : `Cerrar ${n}`, icon: CircleSlash },
} as const

/**
 * Confirmación de cierre/resolución que pide "¿Cómo se resolvió?". La base la
 * exige (mínimo RESOLUTION_NOTE_MIN caracteres) al sacar un ticket de la cola;
 * aquí se valida antes para no esperar al error del servidor. En el cierre
 * masivo es una sola explicación para todo el grupo.
 */
export function ResolutionNoteModal({
  status, count = 1, busy = false, error = '', onCancel, onSubmit,
}: {
  status: 'resolved' | 'closed'
  count?: number
  busy?: boolean
  error?: string
  onCancel: () => void
  onSubmit: (note: string) => void
}) {
  const copy = COPY[status]
  const Icon = copy.icon
  const formId = useId()
  const [note, setNote] = useState('')
  const [touched, setTouched] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  useAutosizeTextarea(textareaRef, note)

  const length = note.trim().length
  const tooShort = length < RESOLUTION_NOTE_MIN

  const submit = (event?: FormEvent) => {
    event?.preventDefault()
    setTouched(true)
    if (tooShort || busy) return
    onSubmit(note.trim())
  }

  return <Modal
    title={copy.title(count)}
    subtitle={count === 1
      ? 'Saldrá de la cola activa. Si el cliente vuelve a responder en el mismo hilo, se reabrirá solo.'
      : 'Saldrán de la cola activa. Si un cliente vuelve a responder en el mismo hilo, su ticket se reabre solo.'}
    icon={<span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-accent/15 text-accent"><Icon size={16} /></span>}
    closeOnBackdrop={false}
    onClose={() => { if (!busy) onCancel() }}
    footer={<>
      <button type="button" className="btn" disabled={busy} onClick={onCancel}>Cancelar</button>
      <button type="submit" form={formId} className="btn btn-primary" disabled={busy}>{busy ? 'Guardando…' : copy.submit(count)}</button>
    </>}
  >
    <form id={formId} className="space-y-3" onSubmit={submit}>
      <Field
        label={count === 1 ? '¿Cómo se resolvió?' : '¿Cómo se resolvieron? (una explicación para todos)'}
        error={touched && tooShort ? `Escribe al menos ${RESOLUTION_NOTE_MIN} caracteres (llevas ${length}).` : undefined}
        hint="Queda en el historial del ticket y en el banner de actividad. Ctrl+Enter para guardar."
      >
        <textarea
          ref={textareaRef}
          autoFocus
          rows={3}
          maxLength={2000}
          className="field min-h-[96px] resize-none"
          placeholder="Ej.: Se reinició el servicio de correo y se validó el envío con el usuario."
          value={note}
          disabled={busy}
          aria-invalid={touched && tooShort}
          onChange={event => setNote(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) submit() }}
        />
      </Field>
      {error && <Alert tone="danger">{error}</Alert>}
    </form>
  </Modal>
}
