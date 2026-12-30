import { useCallback, useEffect, useState, type CSSProperties, type FormEvent } from 'react'
import { Clock3, Palette, RotateCcw, Save } from 'lucide-react'
import { fetchTicketAgeSettings, updateTicketAgeSettings } from './api'
import {
  DEFAULT_TICKET_AGE_SETTINGS,
  validateTicketAgeSettings,
  type TicketAgeSettings,
} from './ticketAge'
import { Alert, ErrorState, LoadingScreen, PageHeader, PanelHeader } from '../../shared/ui'

type SettingKey = keyof TicketAgeSettings

const LEVELS = [
  { key: 'fresh', title: 'Reciente', description: 'Desde que se crea y hasta este límite.', timeKey: 'fresh_until_minutes', colorKey: 'fresh_color', suffix: 'min', multiplier: 1 },
  { key: 'warning', title: 'Atención', description: 'El ticket cambia a amarillo desde este momento.', timeKey: 'warning_from_minutes', colorKey: 'warning_color', suffix: 'h', multiplier: 60 },
  { key: 'danger', title: 'Riesgo', description: 'El ticket cambia a rojo desde este momento.', timeKey: 'danger_from_minutes', colorKey: 'danger_color', suffix: 'h', multiplier: 60 },
  { key: 'critical', title: 'Crítico', description: 'El rojo comienza a pulsar desde este momento.', timeKey: 'critical_from_minutes', colorKey: 'critical_color', suffix: 'h', multiplier: 60 },
] as const

export function TicketAgeSettingsPage() {
  const [settings, setSettings] = useState<TicketAgeSettings | null>(null)
  const [savedSettings, setSavedSettings] = useState<TicketAgeSettings | null>(null)
  const [loadError, setLoadError] = useState('')
  const [formError, setFormError] = useState('')
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoadError('')
    try {
      const next = await fetchTicketAgeSettings()
      setSettings(next)
      setSavedSettings(next)
    } catch (caught) {
      setLoadError(caught instanceof Error ? caught.message : String(caught))
    }
  }, [])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- initial Supabase query
    void load()
  }, [load])

  const setValue = (key: SettingKey, value: string | number) => {
    setSaved(false)
    setSettings(current => current ? { ...current, [key]: value } : current)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!settings) return
    const validationError = validateTicketAgeSettings(settings)
    if (validationError) { setFormError(validationError); return }
    setSaving(true); setSaved(false); setFormError('')
    try {
      const next = await updateTicketAgeSettings(settings)
      setSettings(next); setSavedSettings(next); setSaved(true)
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setSaving(false)
    }
  }

  if (loadError) return <ErrorState message={loadError} retry={() => void load()} />
  if (!settings) return <LoadingScreen label="Cargando configuración…" />

  const changed = JSON.stringify(settings) !== JSON.stringify(savedSettings)

  return (
    <div className="mx-auto max-w-[1050px] space-y-4">
      <PageHeader title="Colores por tiempo activo" description="Define cuándo cambia la alerta visual de los tickets abiertos." />
      <form className="panel overflow-hidden" onSubmit={submit} aria-labelledby="scale-title">
        <PanelHeader id="scale-title" icon={Palette} title="Escala de atención" description="Se cuentan desde el último cambio de estado y solo en horario de atención (lun-vie 8:30-17:30; un día hábil = 9 h)." />
        <ul className="divide-y divide-line">
          {LEVELS.map(level => {
            const time = settings[level.timeKey] / level.multiplier
            const color = settings[level.colorKey]
            return (
              <li key={level.key} className="grid grid-cols-2 items-center gap-4 px-4 py-4 md:grid-cols-[110px_minmax(160px,1fr)_120px_200px]" style={{ '--preview-color': color } as CSSProperties}>
                {/* La vista previa pulsa igual que la tarjeta crítica de la cola. */}
                <div className={`age-preview col-span-2 md:col-span-1 ${level.key === 'critical' ? 'is-pulsing' : ''}`}><Clock3 size={16} aria-hidden="true" /><span>{level.title}</span></div>
                <div className="col-span-2 md:col-span-1">
                  <h3 className="text-[14px] font-semibold text-fg">{level.title}</h3>
                  <p className="text-xs text-muted">{level.description}</p>
                </div>
                <label className="block">
                  <span className="field-label">{level.key === 'fresh' ? 'Hasta' : 'Desde'}</span>
                  <span className="relative block">
                    <input className="field pr-10" type="number" min={level.key === 'fresh' ? 1 : .25} step={level.key === 'fresh' ? 1 : .25} required value={time} onChange={event => setValue(level.timeKey, Number(event.target.value) * level.multiplier)} />
                    <span className="data pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted">{level.suffix}</span>
                  </span>
                </label>
                <div>
                  <span className="field-label">Color</span>
                  <div className="grid grid-cols-[40px_1fr] gap-1.5">
                    <input type="color" className="h-9 w-10 cursor-pointer rounded-control border border-line-strong/70 bg-bg/55 p-1" aria-label={`Color de ${level.title}`} value={color} onChange={event => setValue(level.colorKey, event.target.value)} />
                    <input className="field data" aria-label={`Color hexadecimal de ${level.title}`} pattern="#[0-9a-fA-F]{6}" value={color} onChange={event => setValue(level.colorKey, event.target.value)} />
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
        <div className="space-y-3 border-t border-line px-4 pt-4">
          <p className="rounded-control border border-line bg-bg/40 px-3 py-2 text-xs text-muted"><span className="font-medium text-fg">Intervalo neutro:</span> después del límite verde y antes del amarillo, el ticket conserva el estilo normal.</p>
          {formError && <Alert tone="danger" onDismiss={() => setFormError('')}>{formError}</Alert>}
          {saved && <Alert tone="ok">Configuración guardada para todo el equipo.</Alert>}
        </div>
        <div className="flex flex-col-reverse gap-2 px-4 py-4 sm:flex-row sm:justify-end">
          <button type="button" className="btn btn-ghost" disabled={!changed || saving} onClick={() => { setSettings(savedSettings ?? DEFAULT_TICKET_AGE_SETTINGS); setFormError(''); setSaved(false) }}><RotateCcw size={15} /> Descartar</button>
          <button type="submit" className="btn btn-primary" disabled={!changed || saving}><Save size={15} /> {saving ? 'Guardando…' : 'Guardar cambios'}</button>
        </div>
      </form>
    </div>
  )
}
