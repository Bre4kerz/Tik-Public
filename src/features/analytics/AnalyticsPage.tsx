import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { AlertTriangle, BarChart3, Building2, CheckCircle2, Clock3, Download, Gauge, MessageCircleReply, Ticket, Users } from 'lucide-react'
import { fetchTicketAgeSettings } from '../settings/api'
import { DEFAULT_TICKET_AGE_SETTINGS, type TicketAgeSettings } from '../settings/ticketAge'
import { formatWorkDuration } from '../../shared/businessHours'
import { PRIORITY_LABELS, type TicketPriority, type TicketStatus } from '../tickets/types'
import { ErrorState, Kpi, LoadingScreen, PageHeader, PanelHeader, Segmented, StatusBadge } from '../../shared/ui'
import { StarButton } from '../../shared/ui/StarButton'
import { fetchAnalyticsData } from './api'
import { analyticsStart, buildTicketAnalytics, type AnalyticsMessage, type AnalyticsPeriod, type AnalyticsStatusEvent } from './calculations'
import { exportAnalyticsWorkbook } from './exportExcel'
import { AgentCards, ScoreLegend } from './AgentCards'
import type { ReferenceData } from '../tickets/api'
import type { TicketListItem } from '../tickets/types'

type AnalyticsData = { tickets: TicketListItem[]; messages: AnalyticsMessage[]; events: AnalyticsStatusEvent[]; references: ReferenceData }
type Analytics = NonNullable<ReturnType<typeof buildTicketAnalytics>>

const PERIOD_OPTIONS: { value: AnalyticsPeriod; label: string }[] = [
  { value: 'today', label: 'Hoy' },
  { value: 'day', label: 'Por día' },
  { value: 'week', label: 'Por semana' },
  { value: 'month', label: 'Por mes' },
]
const PRIORITIES: TicketPriority[] = ['urgent', 'high', 'normal', 'low']
const STATUSES: TicketStatus[] = ['open', 'in_progress', 'waiting_customer', 'scheduled', 'resolved', 'closed']

function duration(value: number | null): string {
  return value === null ? 'Sin datos' : formatWorkDuration(value)
}

function percentage(value: number): string {
  return `${Math.round(value)}%`
}

function reportRange(start: Date, end: Date): string {
  const format = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric' })
  return `${format.format(start)} – ${format.format(end)}`
}

/**
 * Flujo de tickets: columnas agrupadas (recibidos vs cerrados) por periodo.
 * Convenciones de dataviz: un solo eje, extremos de 4px redondeados sobre la
 * línea base, 2px de separación entre barras, leyenda + tooltip al pasar el
 * mouse, y la misma información en una tabla para lectores de pantalla.
 */
function TrendChart({ trend }: { trend: Analytics['trend'] }) {
  const maxTrend = Math.max(1, ...trend.flatMap(bucket => [bucket.created, bucket.closed]))
  const barHeight = (value: number) => `${value ? Math.max(3, value / maxTrend * 100) : 0}%`
  return (
    <figure className="m-0">
      <div className="overflow-x-auto px-4 pb-2 pt-6">
        <div className="grid min-w-[max(560px,100%)] grid-cols-[28px_minmax(0,1fr)] gap-2" aria-hidden="true">
          <div className="data flex h-[220px] flex-col justify-between text-right text-[11px] text-muted">
            <span>{maxTrend}</span><span>{Math.ceil(maxTrend / 2)}</span><span>0</span>
          </div>
          <div>
            <div className="relative flex h-[220px] items-end gap-1.5 border-b border-line-strong/60">
              {/* Líneas guía recesivas a la mitad y arriba. */}
              <span className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-line/70" />
              <span className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-line/70" />
              {trend.map(bucket => {
                const net = bucket.created - bucket.closed
                return (
                  <div key={bucket.key} className="group relative flex h-full min-w-[30px] flex-1 items-end justify-center gap-0.5 rounded-t-control hover:bg-raised/40">
                    <div className="w-[min(18px,45%)] rounded-t-[4px] bg-chart-created transition-[height] duration-300" style={{ height: barHeight(bucket.created) }} />
                    <div className="w-[min(18px,45%)] rounded-t-[4px] bg-chart-closed transition-[height] duration-300" style={{ height: barHeight(bucket.closed) }} />
                    <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden w-max -translate-x-1/2 rounded-control border border-line bg-surface px-2.5 py-1.5 text-xs text-fg shadow-overlay group-hover:block">
                      <p className="mb-1 font-medium">{bucket.label}</p>
                      <p className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-chart-created" />Recibidos <span className="data ml-auto pl-3">{bucket.created}</span></p>
                      <p className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-chart-closed" />Cerrados <span className="data ml-auto pl-3">{bucket.closed}</span></p>
                      <p className="mt-1 text-muted">Balance {net >= 0 ? '+' : ''}{net} · atención {duration(bucket.averageResponseMinutes)}</p>
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="mt-1.5 flex gap-1.5">
              {trend.map(bucket => <span key={bucket.key} className="min-w-[30px] flex-1 truncate text-center text-[11px] text-muted">{bucket.label}</span>)}
            </div>
          </div>
        </div>
      </div>
      <figcaption className="flex flex-wrap items-center gap-4 border-t border-line px-4 py-2.5 text-xs text-muted">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-chart-created" aria-hidden="true" />Recibidos</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-chart-closed" aria-hidden="true" />Cerrados</span>
        <span className="ml-auto hidden sm:inline">Balance positivo = crece el backlog</span>
      </figcaption>
      <table className="sr-only">
        <caption>Tickets recibidos y cerrados por periodo</caption>
        <thead><tr><th>Periodo</th><th>Recibidos</th><th>Cerrados</th><th>Primera atención promedio</th></tr></thead>
        <tbody>{trend.map(bucket => <tr key={bucket.key}><td>{bucket.label}</td><td>{bucket.created}</td><td>{bucket.closed}</td><td>{duration(bucket.averageResponseMinutes)}</td></tr>)}</tbody>
      </table>
    </figure>
  )
}

/** Tabla con la receta de DS: cabecera tenue, filas con hover, columnas secundarias ocultas en móvil. */
function MetricsTable({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-line">
            {head.map((label, index) => <th key={label} scope="col" className={`whitespace-nowrap px-4 py-2 text-xs font-medium text-muted ${index === 0 ? 'text-left' : 'text-right'}`}>{label}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.length ? rows.map((cells, rowIndex) => (
            <tr key={rowIndex} className="transition-colors hover:bg-raised/50">
              {cells.map((cell, index) => <td key={index} className={`whitespace-nowrap px-4 py-2.5 ${index === 0 ? 'text-left font-medium text-fg' : 'data text-right text-fg/85'}`}>{cell}</td>)}
            </tr>
          )) : <tr><td colSpan={head.length} className="py-8 text-center text-sm text-muted">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  )
}

export function AnalyticsPage() {
  const [period, setPeriod] = useState<AnalyticsPeriod>('day')
  const [data, setData] = useState<AnalyticsData | null>(null)
  const [settings, setSettings] = useState<TicketAgeSettings>(DEFAULT_TICKET_AGE_SETTINGS)
  const [reportNow, setReportNow] = useState<Date | null>(null)
  const [error, setError] = useState('')
  const [exporting, setExporting] = useState(false)

  const load = useCallback(async () => {
    setError('')
    try {
      const now = new Date()
      const [nextData, nextSettings] = await Promise.all([fetchAnalyticsData(analyticsStart('month', now)), fetchTicketAgeSettings()])
      setData(nextData); setSettings(nextSettings); setReportNow(now)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    }
  }, [])

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- initial Supabase query
    void load()
  }, [load])

  const analytics = useMemo(() => data && reportNow ? buildTicketAnalytics(data.tickets, data.messages, data.events, data.references, period, settings, reportNow) : null, [data, reportNow, period, settings])

  const handleExport = useCallback(async () => {
    if (!analytics) return
    setExporting(true)
    try {
      await exportAnalyticsWorkbook(analytics)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No fue posible generar el archivo de Excel.')
    } finally {
      setExporting(false)
    }
  }, [analytics])

  if (error) return <ErrorState message={error} retry={() => void load()} />
  if (!analytics) return <LoadingScreen label="Calculando indicadores…" />

  const maxPriority = Math.max(1, ...Object.values(analytics.priorities))
  const trendCreated = analytics.trend.reduce((sum, bucket) => sum + bucket.created, 0)
  const trendClosed = analytics.trend.reduce((sum, bucket) => sum + bucket.closed, 0)
  const trendBalance = trendCreated - trendClosed
  const trendCloseRate = trendCreated ? trendClosed / trendCreated * 100 : 0

  return (
    <div className="space-y-4">
      <PageHeader
        title="Indicadores y estadísticas"
        description={`${reportRange(analytics.start, analytics.end)} · tiempos en horario de atención (lun-vie 8:30-17:30)`}
        actions={<>
          <Segmented label="Agrupación del reporte" options={PERIOD_OPTIONS} value={period} onChange={setPeriod} />
          <StarButton disabled={exporting} onClick={() => void handleExport()}><Download size={15} /> {exporting ? 'Generando Excel…' : 'Exportar Excel'}</StarButton>
        </>}
      />

      <section aria-label="Indicadores principales" className="panel grid grid-cols-2 gap-1 p-2 xl:grid-cols-3">
        <Kpi icon={Ticket} label="Tickets recibidos" value={analytics.total} hint={`${analytics.active} siguen activos`} />
        <Kpi icon={MessageCircleReply} label="Primera atención" value={duration(analytics.averageResponseMinutes)} hint={`Promedio · ${percentage(analytics.responseCoverage)} ya atendidos`} />
        <Kpi icon={Clock3} label="Tiempo de resolución" value={duration(analytics.averageResolutionMinutes)} hint="Promedio hasta resolver" />
        <Kpi icon={CheckCircle2} label="Tiempo de cierre" value={duration(analytics.averageCloseMinutes)} hint={`${analytics.completed} terminados`} />
        <Kpi icon={Gauge} label="Objetivo de atención" value={percentage(analytics.responseWithinTarget)} hint={`Antes de ${duration(settings.warning_from_minutes)}`} />
        <Kpi icon={AlertTriangle} label="Sin atender vencidos" value={analytics.overdueUnanswered} hint={`${analytics.unanswered} sin primera atención`} tone={analytics.overdueUnanswered ? 'danger' : 'accent'} highlight />
      </section>

      <div className="grid items-stretch gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(290px,0.65fr)]">
        <section className="panel min-w-0 overflow-hidden" aria-labelledby="trend-title">
          <PanelHeader id="trend-title" icon={BarChart3} title="Flujo de tickets" description="Compara entradas y cierres para detectar crecimiento del backlog." />
          <dl className="grid grid-cols-2 border-b border-line sm:grid-cols-4">
            {[
              { label: 'Recibidos', value: trendCreated, tone: '' },
              { label: 'Cerrados', value: trendClosed, tone: '' },
              { label: 'Balance', value: `${trendBalance > 0 ? '+' : ''}${trendBalance}`, tone: trendBalance > 0 ? 'text-danger' : 'text-ok' },
              { label: 'Tasa de cierre', value: percentage(trendCloseRate), tone: '' },
            ].map(({ label, value, tone }) => (
              <div key={label} className="border-line px-4 py-3 [&:not(:last-child)]:border-r max-sm:[&:nth-child(2)]:border-r-0 max-sm:[&:nth-child(-n+2)]:border-b">
                <dt className="text-xs text-muted">{label}</dt>
                <dd className={`mt-0.5 text-[17px] font-semibold ${tone || 'text-fg'}`}>{value}</dd>
              </div>
            ))}
          </dl>
          <TrendChart trend={analytics.trend} />
        </section>

        <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-1">
          <section className="panel overflow-hidden" aria-labelledby="priority-title">
            <PanelHeader id="priority-title" icon={AlertTriangle} title="Prioridades" description="Distribución del periodo." />
            <ul className="space-y-3 p-4">
              {PRIORITIES.map(priority => (
                <li key={priority} className="grid grid-cols-[70px_minmax(0,1fr)_28px] items-center gap-2.5">
                  <span className="text-xs text-muted">{PRIORITY_LABELS[priority]}</span>
                  <span className="h-2 overflow-hidden rounded-full bg-raised" aria-hidden="true">
                    <span className="block h-full min-w-[2px] rounded-full bg-chart-created" style={{ width: `${analytics.priorities[priority] / maxPriority * 100}%` }} />
                  </span>
                  <span className="data text-right text-fg">{analytics.priorities[priority]}</span>
                </li>
              ))}
            </ul>
          </section>
          <section className="panel flex flex-col justify-center px-4 py-5">
            <Building2 size={20} className="mb-2 text-accent" aria-hidden="true" />
            <p className="text-xs text-muted">Cliente con más solicitudes</p>
            <p className="mt-1 truncate text-[17px] font-semibold text-fg">{analytics.topClient?.name ?? 'Sin datos'}</p>
            <p className="mt-0.5 text-xs text-muted">{analytics.topClient ? `${analytics.topClient.tickets} tickets en el periodo` : 'Aún no hay tickets'}</p>
          </section>
        </div>
      </div>

      <section className="panel overflow-hidden" aria-labelledby="agents-title">
        <PanelHeader id="agents-title" icon={Users} title="Métricas por agente" description="Puntaje por prioridad y metas de tiempo, comparado contra el promedio del equipo." />
        <ScoreLegend />
        <AgentCards agents={analytics.agentCards} baseline={analytics.agentBaseline} trend={analytics.trend} />
      </section>

      <section className="panel overflow-hidden" aria-labelledby="clients-title">
        <PanelHeader id="clients-title" icon={Building2} title="Métricas por cliente" description="Demanda, resolución y nivel de atención." />
        <MetricsTable
          head={['Cliente', 'Tickets', 'Terminados', 'Resolución', 'Primera atención', 'Tiempo de resolución']}
          rows={analytics.clients.map(client => [client.name, client.tickets, client.completed, percentage(client.completionRate), duration(client.averageResponseMinutes), duration(client.averageResolutionMinutes)])}
          empty="Sin actividad de clientes en el periodo."
        />
      </section>

      <section className="panel overflow-hidden" aria-labelledby="status-title">
        <PanelHeader id="status-title" icon={Gauge} title="Estado general" description="Foto actual de los tickets recibidos en el periodo." />
        <ul className="grid grid-cols-2 divide-line sm:grid-cols-3 xl:grid-cols-6">
          {STATUSES.map(status => (
            <li key={status} className="flex items-center justify-between gap-2 border-b border-r border-line px-4 py-3">
              <StatusBadge status={status} />
              <span className="text-[17px] font-semibold text-fg">{analytics.statuses[status]}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
