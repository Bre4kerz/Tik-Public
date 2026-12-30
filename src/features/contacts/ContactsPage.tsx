import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { AlertTriangle, Contact, Pencil, Plus, Search, Trash2, UserPlus } from 'lucide-react'
import { deleteContact, fetchContactsData, saveContact, sharedEmails, type ContactClient, type ContactsData } from './api'
import type { SupportContact } from '../tickets/types'
import { Alert, EmptyState, ErrorState, Field, LoadingScreen, PageHeader, PanelHeader } from '../../shared/ui'
import { useConfirm } from '../../shared/confirm'
import { GlassSelect } from '../../shared/ui/GlassSelect'

function normalize(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

function ClientSelect({ clients, value, onChange, label = 'Cliente' }: { clients: ContactClient[]; value: string; onChange: (value: string) => void; label?: string }) {
  return (
    <GlassSelect
      label={label}
      value={value}
      onChange={onChange}
      placeholder="Elige un cliente…"
      options={clients.map(client => ({ value: client.id, label: client.name }))}
    />
  )
}

function ContactEditor({ contact, clients, ticketCount, onDone, onCancel }: {
  contact: SupportContact; clients: ContactClient[]; ticketCount: number; onDone: () => Promise<void>; onCancel: () => void
}) {
  const [clientId, setClientId] = useState(contact.client_id)
  const [name, setName] = useState(contact.name)
  const [email, setEmail] = useState(contact.email)
  const [phone, setPhone] = useState(contact.phone ?? '')
  const [isActive, setIsActive] = useState(contact.is_active)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const confirm = useConfirm()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (clientId !== contact.client_id) {
      const target = clients.find(client => client.id === clientId)?.name ?? 'el otro cliente'
      const ok = await confirm({
        title: '¿Cambiar de cliente?',
        message: ticketCount > 0
          ? `Este contacto ya tiene ${ticketCount} ticket${ticketCount === 1 ? '' : 's'}: esos se quedan en su cliente actual y el contacto se desactiva ahí. Se crea en ${target}, y los correos nuevos de ${email} llegarán a ${target}.`
          : `Los correos nuevos de ${email} llegarán a ${target}.`,
        confirmLabel: 'Cambiar de cliente',
      })
      if (!ok) return
    }
    setSaving(true); setError('')
    try {
      await saveContact({ id: contact.id, clientId, name, email, phone, isActive })
      await onDone()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
      setSaving(false)
    }
  }

  return (
    <form className="space-y-3 bg-raised/40 px-4 py-4" onSubmit={submit}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nombre *"><input className="field" required value={name} onChange={event => setName(event.target.value)} /></Field>
        <Field label="Correo *"><input className="field data" type="email" required value={email} onChange={event => setEmail(event.target.value)} /></Field>
        <Field label="Cliente *"><ClientSelect clients={clients} value={clientId} onChange={setClientId} /></Field>
        <Field label="Teléfono"><input className="field" value={phone} onChange={event => setPhone(event.target.value)} /></Field>
      </div>
      <label className="flex items-center gap-2 text-sm text-fg">
        <input type="checkbox" checked={isActive} onChange={event => setIsActive(event.target.checked)} />
        Activo <span className="text-muted">(un contacto inactivo no se usa para clasificar correos nuevos)</span>
      </label>
      {error && <Alert tone="danger" onDismiss={() => setError('')}>{error}</Alert>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn" onClick={onCancel} disabled={saving}>Cancelar</button>
        <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Guardando…' : 'Guardar'}</button>
      </div>
    </form>
  )
}

function ContactRow({ contact, clientName, ticketCount, hasMessages, sharedIn, editing, onEdit, onDeleted, children }: {
  contact: SupportContact; clientName: string; ticketCount: number; hasMessages: boolean; sharedIn: number | undefined; editing: boolean; onEdit: () => void; onDeleted: () => Promise<void>; children?: ReactNode
}) {
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const confirm = useConfirm()

  const remove = async () => {
    if (!(await confirm({
      title: '¿Eliminar este contacto?',
      message: `${contact.name} <${contact.email}> se elimina de ${clientName}. Sus correos ya registrados se conservan, pero un correo nuevo de esta dirección ya no abrirá ticket en este cliente. No se puede deshacer.`,
      confirmLabel: 'Eliminar contacto',
      tone: 'danger',
    }))) return
    setDeleting(true); setError('')
    try { await deleteContact(contact.id); await onDeleted() }
    catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); setDeleting(false) }
  }

  const canDelete = ticketCount === 0 && !hasMessages
  const deleteTitle = canDelete ? 'Eliminar contacto' : `Tiene ${ticketCount > 0 ? 'tickets' : 'correos registrados'}: no se puede eliminar, desactívalo desde Editar`

  return (
    <li className={contact.is_active ? '' : 'opacity-60'}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(140px,1fr)_minmax(160px,1.2fr)_minmax(140px,1fr)_90px_auto_auto]">
        <span className="truncate font-medium text-fg" title={contact.name}>{contact.name}</span>
        <span className="data col-start-1 flex min-w-0 items-center gap-2 text-[13px] text-muted sm:col-start-auto">
          <span className="truncate" title={contact.email}>{contact.email}</span>
          {sharedIn && <span className="pill shrink-0 text-orange" title="Este correo está activo en varios clientes: sus correos nuevos se van a triage."><AlertTriangle size={12} aria-hidden="true" />En {sharedIn} clientes</span>}
        </span>
        <span className="col-start-1 truncate text-[13px] text-fg sm:col-start-auto" title={clientName}>{clientName}</span>
        <span className="col-start-1 text-[13px] text-muted sm:col-start-auto">
          {contact.is_active ? `${ticketCount} ticket${ticketCount === 1 ? '' : 's'}` : 'Inactivo'}
        </span>
        <button type="button" className="btn-icon col-start-2 row-start-1 sm:col-start-auto sm:row-start-auto" onClick={onEdit} disabled={editing} title="Editar contacto" aria-label={`Editar ${contact.name}`}><Pencil size={15} /></button>
        <button type="button" className="btn-icon col-start-3 row-start-1 hover:text-danger sm:col-start-auto sm:row-start-auto" onClick={() => void remove()} disabled={deleting || !canDelete} title={deleteTitle} aria-label={`Eliminar ${contact.name}`}><Trash2 size={15} /></button>
        {error && <span className="col-span-full text-xs text-danger">{error}</span>}
      </div>
      {children}
    </li>
  )
}

function NewContactForm({ clients, onCreated }: { clients: ContactClient[]; onCreated: () => Promise<void> }) {
  const [clientId, setClientId] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!clientId) { setError('Elige un cliente.'); return }
    setSaving(true); setError('')
    try {
      await saveContact({ id: null, clientId, name, email, phone, isActive: true })
      setName(''); setEmail(''); setPhone('')
      await onCreated()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="panel overflow-hidden" onSubmit={submit} aria-labelledby="new-contact-title">
      <PanelHeader id="new-contact-title" icon={UserPlus} title="Agregar contacto" description="Los correos nuevos de esta dirección abrirán ticket en el cliente que elijas." />
      <div className="grid gap-4 p-4 sm:grid-cols-2">
        <Field label="Cliente *"><ClientSelect clients={clients} value={clientId} onChange={setClientId} /></Field>
        <Field label="Nombre *"><input className="field" required value={name} onChange={event => setName(event.target.value)} /></Field>
        <Field label="Correo *"><input className="field data" type="email" required value={email} onChange={event => setEmail(event.target.value)} placeholder="nombre@cliente.com" /></Field>
        <Field label="Teléfono"><input className="field" value={phone} onChange={event => setPhone(event.target.value)} /></Field>
      </div>
      {error && <div className="px-4"><Alert tone="danger" onDismiss={() => setError('')}>{error}</Alert></div>}
      <div className="flex justify-end px-4 py-4">
        <button type="submit" className="btn btn-primary" disabled={saving}><Plus size={15} /> {saving ? 'Agregando…' : 'Agregar contacto'}</button>
      </div>
    </form>
  )
}

export function ContactsPage() {
  const [data, setData] = useState<ContactsData | null>(null)
  const [loadError, setLoadError] = useState('')
  const [query, setQuery] = useState('')
  const [clientFilter, setClientFilter] = useState('')
  const [onlyShared, setOnlyShared] = useState(false)
  const [showInactive, setShowInactive] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    setLoadError('')
    try { setData(await fetchContactsData()) }
    catch (caught) { setLoadError(caught instanceof Error ? caught.message : String(caught)) }
  }, [])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- initial Supabase query
    void load()
  }, [load])

  const clientNames = useMemo(() => new Map((data?.clients ?? []).map(client => [client.id, client.name])), [data])
  const shared = useMemo(() => sharedEmails(data?.contacts ?? []), [data])

  const visible = useMemo(() => {
    if (!data) return []
    const needle = normalize(query.trim())
    return data.contacts.filter(contact => {
      if (!showInactive && !contact.is_active) return false
      if (clientFilter && contact.client_id !== clientFilter) return false
      if (onlyShared && !(contact.is_active && shared.has(contact.email.toLowerCase()))) return false
      if (!needle) return true
      return normalize(`${contact.name} ${contact.email} ${clientNames.get(contact.client_id) ?? ''}`).includes(needle)
    })
  }, [data, query, clientFilter, onlyShared, showInactive, shared, clientNames])

  if (loadError) return <ErrorState message={loadError} retry={() => void load()} />
  if (!data) return <LoadingScreen label="Cargando contactos…" />

  return (
    <div className="mx-auto max-w-[1100px] space-y-4">
      <PageHeader title="Contactos de clientes" description="Un correo nuevo abre ticket en el cliente de su contacto. Corrige aquí los que estén en el cliente equivocado." />

      {shared.size > 0 && (
        <Alert tone="warn">
          {shared.size} correo{shared.size === 1 ? ' está' : 's están'} activo{shared.size === 1 ? '' : 's'} en varios clientes; sus correos nuevos se van a triage.{' '}
          <button type="button" className="underline" onClick={() => { setOnlyShared(true); setClientFilter(''); setQuery('') }}>Ver cuáles</button>
        </Alert>
      )}
      {notice && <Alert tone="ok" onDismiss={() => setNotice('')}>{notice}</Alert>}

      <section className="panel overflow-hidden" aria-labelledby="contacts-title">
        <PanelHeader id="contacts-title" icon={Contact} title="Contactos" description={`${visible.length} de ${data.contacts.length}`} />
        <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-[minmax(0,1fr)_260px]">
          <label className="relative block">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
            <input className="field pl-9" value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar por nombre, correo o cliente" aria-label="Buscar contacto" />
          </label>
          <GlassSelect
            label="Filtrar por cliente"
            value={clientFilter}
            onChange={setClientFilter}
            options={[{ value: '', label: 'Todos los clientes' }, ...data.clients.map(client => ({ value: client.id, label: client.name }))]}
          />
          <div className="flex flex-wrap gap-4 text-sm text-fg sm:col-span-2">
            <label className="flex items-center gap-2"><input type="checkbox" checked={onlyShared} onChange={event => setOnlyShared(event.target.checked)} /> Solo correos en varios clientes</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={showInactive} onChange={event => setShowInactive(event.target.checked)} /> Mostrar inactivos</label>
          </div>
        </div>
        {visible.length === 0
          ? <EmptyState icon={Contact} title="Sin contactos" description="Ningún contacto coincide con la búsqueda." />
          : (
            <ul className="divide-y divide-line">
              {visible.map(contact => (
                <ContactRow
                  key={contact.id}
                  contact={contact}
                  clientName={clientNames.get(contact.client_id) ?? '—'}
                  ticketCount={data.ticketCounts[contact.id] ?? 0}
                  hasMessages={data.withMessages.has(contact.id)}
                  sharedIn={contact.is_active ? shared.get(contact.email.toLowerCase()) : undefined}
                  editing={editingId === contact.id}
                  onEdit={() => setEditingId(contact.id)}
                  onDeleted={async () => { setNotice(`Contacto ${contact.email} eliminado.`); await load() }}
                >
                  {editingId === contact.id && (
                    <ContactEditor
                      contact={contact}
                      clients={data.clients}
                      ticketCount={data.ticketCounts[contact.id] ?? 0}
                      onCancel={() => setEditingId(null)}
                      onDone={async () => { setEditingId(null); setNotice(`Contacto ${contact.email} guardado.`); await load() }}
                    />
                  )}
                </ContactRow>
              ))}
            </ul>
          )}
      </section>

      <NewContactForm clients={data.clients} onCreated={async () => { setNotice('Contacto agregado.'); await load() }} />
    </div>
  )
}
