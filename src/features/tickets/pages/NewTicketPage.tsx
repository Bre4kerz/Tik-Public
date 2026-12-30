import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowLeft, Paperclip, Save } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../../contexts/AuthContext'
import { createTicket, fetchReferenceData, uploadAttachments, validateAttachments, type ReferenceData } from '../api'
import type { TicketPriority } from '../types'
import { Alert, ErrorState, Field, FileList, LoadingScreen, PageHeader, useAutosizeTextarea } from '../../../shared/ui'
import { memberOptions, priorityOptions } from '../components/options'
import { GlassSelect } from '../../../shared/ui/GlassSelect'

/** Paso numerado del formulario: las tres secciones se llenan en orden. */
function FormStep({ step, title, description, children }: { step: number; title: string; description: string; children: ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-5 sm:px-6">
      <div className="mb-4 flex items-start gap-3">
        <span className="data inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-control bg-accent/15 font-medium text-accent ring-1 ring-inset ring-accent/30">{step}</span>
        <div>
          <h2 className="text-[15px] font-semibold text-fg">{title}</h2>
          <p className="text-xs text-muted">{description}</p>
        </div>
      </div>
      {children}
    </section>
  )
}

export function NewTicketPage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const [references, setReferences] = useState<ReferenceData | null>(null)
  const [loadError, setLoadError] = useState('')
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [clientId, setClientId] = useState('')
  const [clientQuery, setClientQuery] = useState('')
  const bodyRef = useRef<HTMLTextAreaElement | null>(null)
  const [contactName, setContactName] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [priority, setPriority] = useState<TicketPriority>('normal')
  const [assigneeUserId, setAssigneeUserId] = useState(user?.id ?? '')
  const [files, setFiles] = useState<File[]>([])

  useEffect(() => {
    fetchReferenceData().then(setReferences).catch(error => setLoadError(error instanceof Error ? error.message : String(error)))
  }, [])

  useAutosizeTextarea(bodyRef, body)

  const clientContacts = useMemo(() => references?.contacts.filter(contact => contact.client_id === clientId) ?? [], [references, clientId])

  const selectClientByName = (name: string) => {
    setClientQuery(name)
    const match = references?.clients.find(client => client.name.toLowerCase() === name.trim().toLowerCase())
    setClientId(match?.id ?? '')
    setContactName(''); setContactEmail(''); setContactPhone('')
  }

  const selectContact = (contactId: string) => {
    const contact = clientContacts.find(item => item.id === contactId)
    if (!contact) return
    setContactName(contact.name)
    setContactEmail(contact.email)
    setContactPhone(contact.phone ?? '')
  }

  const chooseFiles = (nextFiles: File[]) => {
    try {
      const merged = [...files, ...nextFiles]
      validateAttachments(merged)
      setFiles(merged)
      setFormError('')
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : String(caught))
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!user || !clientId || !contactName.trim() || !contactEmail.trim() || !subject.trim() || !body.trim()) {
      setFormError('Completa todos los campos obligatorios.')
      return
    }
    setSaving(true)
    setFormError('')
    try {
      const created = await createTicket({ clientId, contactName, contactEmail, contactPhone, subject, body, priority, assigneeUserId: assigneeUserId || null })
      let uploadWarning = ''
      if (files.length) {
        try { await uploadAttachments(created.ticket_id, created.initial_message_id, files, user.id) }
        catch (caught) { uploadWarning = caught instanceof Error ? caught.message : 'Algunos adjuntos no se cargaron.' }
      }
      navigate(`/tickets/${created.ticket_id}`, { replace: true, state: uploadWarning ? { notice: `El ticket se creó, pero ${uploadWarning}` } : undefined })
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : 'No fue posible crear el ticket.')
    } finally {
      setSaving(false)
    }
  }

  if (loadError) return <ErrorState message={loadError} retry={() => window.location.reload()} />
  if (!references) return <LoadingScreen label="Preparando el formulario…" />

  return (
    <div className="mx-auto max-w-[1050px] space-y-4">
      <PageHeader
        before={<Link className="mb-3 inline-flex items-center gap-1.5 text-[13px] text-muted no-underline hover:text-accent" to="/tickets"><ArrowLeft size={15} aria-hidden="true" /> Volver a tickets</Link>}
        title="Nuevo ticket"
        description="Copia aquí la solicitud recibida por correo. El cliente no necesita una cuenta."
      />
      <form className="panel overflow-hidden" onSubmit={submit}>
        <FormStep step={1} title="Cliente y solicitante" description="Relaciona el correo con el catálogo compartido del CMDB.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Cliente *">
              <input className="field" required list="client-options" value={clientQuery} onChange={event => selectClientByName(event.target.value)} placeholder="Escribe para buscar" />
              <datalist id="client-options">{references.clients.map(client => <option key={client.id} value={client.name} />)}</datalist>
            </Field>
            <Field label="Contacto existente">
              <GlassSelect
                label="Contacto registrado"
                value=""
                disabled={!clientId || !clientContacts.length}
                placeholder={clientContacts.length ? 'Seleccionar para completar datos' : 'No hay contactos registrados'}
                options={clientContacts.map(contact => ({ value: contact.id, label: `${contact.name} · ${contact.email}` }))}
                onChange={selectContact}
              />
            </Field>
            <Field label="Nombre del contacto *"><input className="field" required value={contactName} onChange={event => setContactName(event.target.value)} placeholder="Quién solicita ayuda" /></Field>
            <Field label="Correo del contacto *"><input className="field" required type="email" value={contactEmail} onChange={event => setContactEmail(event.target.value)} placeholder="contacto@cliente.com" /></Field>
            <Field label="Teléfono"><input className="field" value={contactPhone} onChange={event => setContactPhone(event.target.value)} placeholder="Opcional" /></Field>
          </div>
        </FormStep>

        <FormStep step={2} title="Solicitud" description="Conserva el asunto y contenido original del correo.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Asunto *" className="sm:col-span-2"><input className="field" required value={subject} onChange={event => setSubject(event.target.value)} placeholder="Ej. No puedo acceder al sistema de facturación" /></Field>
            <Field label="Prioridad"><GlassSelect label="Prioridad" value={priority} options={priorityOptions()} onChange={value => setPriority(value as TicketPriority)} /></Field>
            <Field label="Responsable inicial"><GlassSelect label="Responsable inicial" value={assigneeUserId} options={memberOptions(references.members)} onChange={setAssigneeUserId} /></Field>
            <Field label="Mensaje recibido *" className="sm:col-span-2"><textarea ref={bodyRef} className="field min-h-[180px] resize-none" required rows={9} value={body} onChange={event => setBody(event.target.value)} placeholder="Pega el contenido del correo recibido" /></Field>
          </div>
        </FormStep>

        <FormStep step={3} title="Archivos" description="Hasta 10 archivos de 10 MB. Se guardan en un bucket privado.">
          <label className="flex min-h-[120px] cursor-pointer flex-col items-center justify-center gap-1 rounded-panel border border-dashed border-line-strong/70 bg-bg/30 px-4 text-center text-muted transition-colors hover:border-accent hover:bg-accent/[0.06] hover:text-fg focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/40">
            <Paperclip size={20} aria-hidden="true" />
            <span className="text-[13px] font-medium text-fg">Seleccionar adjuntos</span>
            <span className="text-xs">PDF, imágenes, documentos, texto o ZIP</span>
            <input type="file" multiple className="sr-only" onChange={event => { chooseFiles(Array.from(event.target.files ?? [])); event.target.value = '' }} />
          </label>
          {files.length > 0 && <div className="mt-3"><FileList files={files} onRemove={index => setFiles(files.filter((_, itemIndex) => itemIndex !== index))} /></div>}
        </FormStep>

        {formError && <div className="px-4 pt-4 sm:px-6"><Alert tone="danger" onDismiss={() => setFormError('')}>{formError}</Alert></div>}
        <div className="flex flex-col-reverse gap-2 px-4 py-4 sm:flex-row sm:justify-end sm:px-6">
          <Link className="btn" to="/tickets">Cancelar</Link>
          <button type="submit" className="btn btn-primary" disabled={saving}><Save size={15} /> {saving ? 'Creando ticket…' : 'Crear ticket'}</button>
        </div>
      </form>
    </div>
  )
}
