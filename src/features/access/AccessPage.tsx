import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Shield, UserPlus } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { authorizeMember, listAllMembers, updateMember } from '../tickets/api'
import { AREA_LABELS, type SupportArea, type SupportMember, type SupportRole } from '../tickets/types'
import { Alert, ErrorState, Field, LoadingScreen, PageHeader, PanelHeader } from '../../shared/ui'
import { GlassSelect } from '../../shared/ui/GlassSelect'
import { StarButton } from '../../shared/ui/StarButton'

const ROLE_OPTIONS = [
  { value: 'agent', label: 'Agente' },
  { value: 'supervisor', label: 'Supervisor' },
  { value: 'viewer', label: 'Pantalla (solo lectura)' },
]

const AREA_OPTIONS = Object.entries(AREA_LABELS).map(([value, label]) => ({ value, label }))

function MemberRow({ member, refresh }: { member: SupportMember; refresh: () => Promise<void> }) {
  const [role, setRole] = useState<SupportRole>(member.role)
  const [name, setName] = useState(member.display_name)
  const [active, setActive] = useState(member.is_active)
  const [area, setArea] = useState<SupportArea>(member.area)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const changed = role !== member.role || name !== member.display_name || active !== member.is_active || area !== member.area
  const save = async () => {
    setSaving(true); setError('')
    try { await updateMember(member.user_id, role, active, name, area); await refresh() }
    catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)) }
    finally { setSaving(false) }
  }
  return (
    <li className={`grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 px-4 py-3 transition-opacity sm:grid-cols-[auto_minmax(180px,1fr)_120px_130px_100px_auto] ${active ? '' : 'opacity-60'}`}>
      <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-raised text-xs font-semibold text-fg" aria-hidden="true">{(name || member.email).charAt(0).toUpperCase()}</span>
      <div className="min-w-0">
        <input aria-label={`Nombre de ${member.email}`} className="field h-7 border-transparent bg-transparent px-1.5 font-medium hover:border-line-strong/50 focus:bg-bg/55" value={name} onChange={event => setName(event.target.value)} />
        <span className="block truncate px-1.5 text-xs text-muted">{member.email}</span>
        {error && <span className="block px-1.5 text-xs text-danger">{error}</span>}
      </div>
      <div className="col-span-2 sm:col-span-1"><GlassSelect label="Equipo" className="h-8 text-[13px]" value={area} options={AREA_OPTIONS} onChange={value => setArea(value as SupportArea)} /></div>
      <div className="col-span-2 sm:col-span-1"><GlassSelect label="Rol" className="h-8 text-[13px]" value={role} options={ROLE_OPTIONS} onChange={value => setRole(value as SupportRole)} /></div>
      <label className="col-span-2 flex items-center gap-2 text-[13px] text-muted sm:col-span-1">
        <input type="checkbox" className="h-4 w-4" checked={active} onChange={event => setActive(event.target.checked)} />
        {active ? 'Activo' : 'Inactivo'}
      </label>
      <button type="button" className="btn col-span-2 h-7 px-2 text-xs sm:col-span-1" disabled={!changed || saving} onClick={() => void save()}>{saving ? 'Guardando…' : 'Guardar'}</button>
    </li>
  )
}

export function AccessPage() {
  const { member: me } = useAuth()
  const [members, setMembers] = useState<SupportMember[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState<SupportRole>('agent')
  const [area, setArea] = useState<SupportArea>(me?.area ?? 'servers')
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')

  const load = useCallback(async () => {
    setLoadError('')
    try { setMembers(await listAllMembers()) }
    catch (caught) { setLoadError(caught instanceof Error ? caught.message : String(caught)) }
  }, [])
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- initial Supabase query
    void load()
  }, [load])

  const submit = async (event: FormEvent) => {
    event.preventDefault(); setSaving(true); setFormError('')
    try { await authorizeMember(email, role, name, area); setEmail(''); setName(''); setRole('agent'); await load() }
    catch (caught) { setFormError(caught instanceof Error ? caught.message : String(caught)) }
    finally { setSaving(false) }
  }

  return (
    <div className="mx-auto max-w-[1050px] space-y-4">
      <PageHeader title="Acceso a soporte" description="Autoriza cuentas existentes de Supabase sin conceder permisos del CMDB." />
      <section className="panel overflow-hidden" aria-labelledby="team-title">
        <PanelHeader id="team-title" icon={Shield} title="Equipo autorizado" description="Cada miembro solo ve y atiende los tickets de su equipo." />
        {loadError ? <ErrorState message={loadError} retry={() => void load()} /> : !members ? <LoadingScreen /> : (
          <ul className="divide-y divide-line">{members.map(member => <MemberRow key={member.user_id} member={member} refresh={load} />)}</ul>
        )}
      </section>
      <form className="panel overflow-hidden" onSubmit={submit} aria-labelledby="authorize-title">
        <PanelHeader id="authorize-title" icon={UserPlus} title="Autorizar usuario" description="La cuenta ya debe existir en el mismo proyecto Supabase." />
        <div className="grid gap-4 p-4 sm:grid-cols-[1.2fr_1fr_0.7fr_0.7fr]">
          <Field label="Correo *"><input className="field" type="email" required value={email} onChange={event => setEmail(event.target.value)} /></Field>
          <Field label="Nombre visible"><input className="field" value={name} onChange={event => setName(event.target.value)} /></Field>
          <Field label="Equipo"><GlassSelect label="Equipo" value={area} options={AREA_OPTIONS} onChange={value => setArea(value as SupportArea)} /></Field>
          <Field label="Rol"><GlassSelect label="Rol" value={role} options={ROLE_OPTIONS} onChange={value => setRole(value as SupportRole)} /></Field>
        </div>
        {formError && <div className="px-4"><Alert tone="danger" onDismiss={() => setFormError('')}>{formError}</Alert></div>}
        <div className="flex justify-end px-4 py-4">
          <StarButton type="submit" variant="primary" disabled={saving}><UserPlus size={15} /> {saving ? 'Autorizando…' : 'Autorizar'}</StarButton>
        </div>
      </form>
    </div>
  )
}
