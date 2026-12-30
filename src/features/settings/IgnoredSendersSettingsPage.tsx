import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { AtSign, Ban, Globe, Plus, ShieldOff, X } from 'lucide-react'
import { addIgnoredSender, fetchIgnoredSenders, removeIgnoredSender, type IgnoreMatchType, type IgnoredSender } from './api'
import { Alert, EmptyState, ErrorState, Field, formatDate, LoadingScreen, PageHeader, PanelHeader } from '../../shared/ui'
import { useConfirm } from '../../shared/confirm'
import { GlassSelect } from '../../shared/ui/GlassSelect'
import { StarButton } from '../../shared/ui/StarButton'

const MATCH_TYPE: Record<IgnoreMatchType, { label: string; icon: typeof Globe; tone: string }> = {
  domain: { label: 'Dominio', icon: Globe, tone: 'text-violet' },
  sender: { label: 'Correo exacto', icon: AtSign, tone: 'text-accent' },
}

function IgnoredSenderRow({ rule, onRemoved }: { rule: IgnoredSender; onRemoved: () => Promise<void> }) {
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState('')
  const confirm = useConfirm()
  const type = MATCH_TYPE[rule.match_type]
  const TypeIcon = type.icon

  const remove = async () => {
    if (!(await confirm({
      title: '¿Quitar esta regla?',
      message: `Los correos de "${rule.pattern}" volverán a pasar por la clasificación normal.`,
      confirmLabel: 'Quitar regla',
      tone: 'danger',
    }))) return
    setRemoving(true); setError('')
    try { await removeIgnoredSender(rule.id); await onRemoved() }
    catch (caught) { setError(caught instanceof Error ? caught.message : String(caught)); setRemoving(false) }
  }

  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 sm:grid-cols-[120px_minmax(140px,1fr)_minmax(120px,1.2fr)_150px_auto]">
      <span className={`pill ${type.tone}`}><TypeIcon size={12} aria-hidden="true" />{type.label}</span>
      <span className="data truncate text-fg" title={rule.pattern}>{rule.pattern}</span>
      <span className="col-start-2 truncate text-[13px] text-muted sm:col-start-auto">{rule.reason || 'Sin motivo'}</span>
      <time className="data col-start-2 text-muted sm:col-start-auto">{formatDate(rule.created_at)}</time>
      <button type="button" className="btn-icon col-start-3 row-start-1 hover:text-danger sm:col-start-auto sm:row-start-auto" disabled={removing} onClick={() => void remove()} title="Quitar regla" aria-label={`Quitar regla ${rule.pattern}`}><X size={15} /></button>
      {error && <span className="col-span-full text-xs text-danger">{error}</span>}
    </li>
  )
}

export function IgnoredSendersSettingsPage() {
  const [rules, setRules] = useState<IgnoredSender[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [matchType, setMatchType] = useState<IgnoreMatchType>('domain')
  const [pattern, setPattern] = useState('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')

  const load = useCallback(async () => {
    setLoadError('')
    try { setRules(await fetchIgnoredSenders()) }
    catch (caught) { setLoadError(caught instanceof Error ? caught.message : String(caught)) }
  }, [])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- initial Supabase query
    void load()
  }, [load])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!pattern.trim()) { setFormError('Captura un correo o dominio.'); return }
    setSaving(true); setFormError('')
    try {
      await addIgnoredSender(matchType, pattern, reason)
      setPattern(''); setReason('')
      await load()
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setSaving(false)
    }
  }

  if (loadError) return <ErrorState message={loadError} retry={() => void load()} />
  if (!rules) return <LoadingScreen label="Cargando configuración…" />

  return (
    <div className="mx-auto max-w-[1050px] space-y-4">
      <PageHeader title="Remitentes ignorados" description="Los correos de estos dominios o direcciones nunca llegan a la bandeja de triage ni gastan clasificación." />
      <section className="panel overflow-hidden" aria-labelledby="rules-title">
        <PanelHeader id="rules-title" icon={ShieldOff} title="Reglas activas" description={`${rules.length} regla${rules.length === 1 ? '' : 's'} configurada${rules.length === 1 ? '' : 's'}.`} />
        {rules.length === 0
          ? <EmptyState icon={ShieldOff} title="Todavía no hay reglas" description="Agrega abajo un dominio o un correo para dejar de recibir sus mensajes en triage." />
          : <ul className="divide-y divide-line">{rules.map(rule => <IgnoredSenderRow key={rule.id} rule={rule} onRemoved={load} />)}</ul>}
      </section>
      <form className="panel overflow-hidden" onSubmit={submit} aria-labelledby="add-rule-title">
        <PanelHeader id="add-rule-title" icon={Ban} title="Agregar regla" description="Un dominio bloquea cualquier correo de ese dominio; un correo exacto solo esa dirección." />
        <div className="grid gap-4 p-4 sm:grid-cols-[180px_minmax(0,1fr)]">
          <Field label="Tipo *"><GlassSelect label="Tipo" value={matchType} options={[{ value: 'domain', label: 'Dominio' }, { value: 'sender', label: 'Correo exacto' }]} onChange={value => setMatchType(value as IgnoreMatchType)} /></Field>
          <Field label={matchType === 'domain' ? 'Dominio *' : 'Correo *'}><input className="field data" required value={pattern} onChange={event => setPattern(event.target.value)} placeholder={matchType === 'domain' ? 'fortinet-notifications.com' : 'donotreply@example.com'} /></Field>
          <Field label="Motivo (opcional)" className="sm:col-span-2"><input className="field" value={reason} onChange={event => setReason(event.target.value)} placeholder="Ej. Notificaciones automáticas de OTP" /></Field>
        </div>
        {formError && <div className="px-4"><Alert tone="danger" onDismiss={() => setFormError('')}>{formError}</Alert></div>}
        <div className="flex justify-end px-4 py-4">
          <StarButton type="submit" variant="primary" disabled={saving}><Plus size={15} /> {saving ? 'Agregando…' : 'Agregar regla'}</StarButton>
        </div>
      </form>
    </div>
  )
}
