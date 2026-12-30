import type { ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import { formatWorkDuration } from '../../shared/businessHours'
import { PRIORITY_LABELS, STATUS_LABELS, type TicketPriority, type TicketStatus } from '../tickets/types'
import { statusColor } from '../../shared/ui/ticketColors'
import type { AgentCard, AgentTeamBaseline, TrendBucket } from './calculations'
import { FULL_CONFIDENCE_TICKETS, LOAD_WEIGHT, PRIORITY_TARGETS, PRIORITY_WEIGHTS, SCORE_COMPONENTS, type AgentScore } from './agentScore'

const STATUS_ORDER: TicketStatus[] = ['open', 'in_progress', 'waiting_customer', 'scheduled', 'resolved', 'closed']

function duration(value: number | null): string {
  return value === null ? 'Sin datos' : formatWorkDuration(value)
}

function initials(name: string): string {
  const parts = name.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean)
  return ((parts[0]?.[0] ?? '?') + (parts[1]?.[0] ?? '')).toUpperCase()
}

/**
 * Diferencia contra el promedio del equipo. En tiempos, menos es mejor (verde);
 * dentro de ±5% se considera igual al equipo.
 */
function Delta({ value, team, lowerIsBetter = true }: { value: number | null; team: number | null; lowerIsBetter?: boolean }) {
  if (value === null || team === null || team <= 0) return null
  const change = (value - team) / team * 100
  if (Math.abs(change) < 5) return <span className="text-[11px] text-muted">≈ equipo</span>
  const better = lowerIsBetter ? change < 0 : change > 0
  return (
    <span className={`data text-[11px] ${better ? 'text-ok' : 'text-danger'}`} title={`${better ? 'Mejor' : 'Peor'} que el promedio del equipo`}>
      {change < 0 ? '▼' : '▲'} {Math.round(Math.abs(change))}%
    </span>
  )
}

/** Diferencia en puntos contra el equipo (para el puntaje, que ya es 0-100). */
function PointsDelta({ value, team }: { value: number | null; team: number | null }) {
  if (value === null || team === null) return null
  const change = Math.round(value - team)
  if (Math.abs(change) < 3) return <span className="text-[11px] text-muted">≈ equipo</span>
  return (
    <span className={`data text-[11px] ${change > 0 ? 'text-ok' : 'text-danger'}`} title={`Equipo: ${Math.round(team)} pts`}>
      {change > 0 ? '▲ +' : '▼ '}{change} pts
    </span>
  )
}

function scoreTone(value: number | null): string {
  if (value === null) return 'text-muted'
  if (value >= 85) return 'text-ok'
  if (value >= 65) return 'text-warn'
  return 'text-danger'
}

function scoreBar(value: number | null): string {
  if (value === null) return 'bg-line'
  if (value >= 85) return 'bg-ok'
  if (value >= 65) return 'bg-warn'
  return 'bg-danger'
}

function ScoreBreakdown({ score, team }: { score: AgentScore; team: AgentScore }) {
  return (
    <ul className="space-y-1.5">
      {SCORE_COMPONENTS.map(({ key, label, weight, help }) => {
        const part = score[key]
        return (
          <li key={key} className="grid grid-cols-[minmax(0,1fr)_60px_34px_46px] items-center gap-2 text-[11px]" title={`${help} Equipo: ${team[key].rate === null ? 'sin datos' : `${Math.round(team[key].rate ?? 0)}%`}.`}>
            <span className="truncate text-muted">{label} <span className="text-muted/70">· {Math.round(weight * 100)}%</span></span>
            <span className="h-1.5 overflow-hidden rounded-full bg-raised" aria-hidden="true">
              <span className={`block h-full rounded-full ${scoreBar(part.rate)}`} style={{ width: `${part.rate ?? 0}%` }} />
            </span>
            <span className="data text-right text-fg">{part.rate === null ? '—' : `${Math.round(part.rate)}%`}</span>
            <span className="data text-right text-muted">{part.total ? `${part.hits}/${part.total}` : ''}</span>
          </li>
        )
      })}
      <li className="grid grid-cols-[minmax(0,1fr)_60px_34px_46px] items-center gap-2 border-t border-line pt-1.5 text-[11px]" title={`Puntos de prioridad asignados (urgente ×4 … baja ×1) contra el agente con más carga, que saca 100%. Equipo: ${team.load.rate === null ? 'sin datos' : `${Math.round(team.load.rate)}%`}.`}>
        <span className="truncate text-muted">Carga <span className="text-muted/70">· {Math.round(LOAD_WEIGHT * 100)}%</span></span>
        <span className="h-1.5 overflow-hidden rounded-full bg-raised" aria-hidden="true">
          <span className="block h-full rounded-full bg-accent" style={{ width: `${score.load.rate ?? 0}%` }} />
        </span>
        <span className="data text-right text-fg">{score.load.rate === null ? '—' : `${Math.round(score.load.rate)}%`}</span>
        <span className="data whitespace-nowrap text-right text-muted">{score.load.points} pts</span>
      </li>
    </ul>
  )
}

/** Aviso cuando el desempeño se acercó al promedio del equipo por tener pocos tickets. */
function ConfidenceNote({ score, tickets }: { score: AgentScore; tickets: number }) {
  if (score.performance === null || score.confidence >= 1) return null
  return (
    <p className="mt-2 text-[11px] leading-snug text-muted" title={`Con ${FULL_CONFIDENCE_TICKETS} tickets o más cuenta completo su desempeño propio.`}>
      Con {tickets} ticket{tickets === 1 ? '' : 's'}, su desempeño ({Math.round(score.performance)}) cuenta al {Math.round(score.confidence * 100)}% y el resto toma el promedio del equipo.
    </p>
  )
}

const PRIORITY_ORDER: TicketPriority[] = ['urgent', 'high', 'normal', 'low']

/** Explica cómo se calcula el puntaje y qué metas usa. */
export function ScoreLegend() {
  return (
    <details className="group border-b border-line px-4 py-2.5 text-xs text-muted">
      <summary className="cursor-pointer select-none text-fg/85 hover:text-fg">¿Cómo se calcula el puntaje?</summary>
      <div className="mt-2.5 grid gap-4 lg:grid-cols-2">
        <ul className="space-y-1">
          {SCORE_COMPONENTS.map(({ key, label, weight, help }) => (
            <li key={key}><span className="font-medium text-fg">{label} ({Math.round(weight * 100)}%):</span> {help}</li>
          ))}
          <li>Todos los tiempos cuentan solo el horario de atención: lunes a viernes de 8:30 a 17:30 (un día hábil = 9 h). No se consideran días festivos.</li>
          <li><span className="font-medium text-fg">Carga ({Math.round(LOAD_WEIGHT * 100)}%):</span> puntos de prioridad asignados en el periodo contra el agente con más carga, que saca 100%. Premia atender más y más urgente.</li>
          <li>Cada ticket pesa según su prioridad: urgente ×{PRIORITY_WEIGHTS.urgent}, alta ×{PRIORITY_WEIGHTS.high}, normal ×{PRIORITY_WEIGHTS.normal}, baja ×{PRIORITY_WEIGHTS.low}. Si un componente no tiene datos, su peso se reparte entre los demás.</li>
          <li>Con pocos tickets el desempeño se acerca al promedio del equipo: con 1 ticket cuenta 10% el propio, con {FULL_CONFIDENCE_TICKETS} o más cuenta completo. Así nadie llega a 100 por un solo ticket.</li>
        </ul>
        <table className="w-full max-w-sm self-start">
          <thead><tr className="text-left"><th className="py-1 font-medium">Prioridad</th><th className="py-1 font-medium">1ª atención</th><th className="py-1 font-medium">Resolución</th></tr></thead>
          <tbody className="data">
            {PRIORITY_ORDER.map(priority => (
              <tr key={priority} className="border-t border-line">
                <td className="py-1 font-sans">{PRIORITY_LABELS[priority]}</td>
                <td className="py-1 text-fg">{formatWorkDuration(PRIORITY_TARGETS[priority].responseMinutes)}</td>
                <td className="py-1 text-fg">{formatWorkDuration(PRIORITY_TARGETS[priority].resolutionMinutes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

function StatusBar({ statuses, total }: { statuses: AgentCard['statuses']; total: number }) {
  const present = STATUS_ORDER.filter(status => statuses[status] > 0)
  return (
    <div>
      <div className="flex h-2 overflow-hidden rounded-full bg-raised" role="img" aria-label={present.map(status => `${STATUS_LABELS[status]} ${statuses[status]}`).join(', ')}>
        {present.map(status => (
          <span key={status} className="h-full first:rounded-l-full last:rounded-r-full [&:not(:last-child)]:mr-[2px]" style={{ width: `${statuses[status] / total * 100}%`, backgroundColor: statusColor(status) }} title={`${STATUS_LABELS[status]}: ${statuses[status]}`} />
        ))}
      </div>
      <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted">
        {present.map(status => (
          <li key={status} className="flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: statusColor(status) }} aria-hidden="true" />
            {STATUS_LABELS[status]} <span className="data text-fg/85">{statuses[status]}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function CompletedSparkline({ values, trend }: { values: number[]; trend: TrendBucket[] }) {
  const max = Math.max(1, ...values)
  const total = values.reduce((sum, value) => sum + value, 0)
  return (
    <div>
      <div className="flex h-9 items-end gap-[2px]" role="img" aria-label={`Terminados por periodo: ${trend.map((bucket, index) => `${bucket.label} ${values[index]}`).join(', ')}`}>
        {values.map((value, index) => (
          <span
            key={trend[index]?.key ?? index}
            className={`flex-1 rounded-t-[2px] ${value ? 'bg-chart-closed' : 'bg-line'}`}
            style={{ height: value ? `${Math.max(12, value / max * 100)}%` : '2px' }}
            title={`${trend[index]?.label}: ${value} terminado${value === 1 ? '' : 's'}`}
          />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-muted">
        <span>{trend[0]?.label}</span>
        <span title="Tickets suyos terminados en el periodo, incluidos los que se crearon antes">{total} terminados en el periodo</span>
        <span>{trend[trend.length - 1]?.label}</span>
      </div>
    </div>
  )
}

function Metric({ label, value, delta }: { label: string; value: string | number; delta?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-[11px] text-muted">{label}</dt>
      <dd className="flex items-baseline gap-1.5">
        <span className="data truncate text-[14px] font-semibold text-fg">{value}</span>
        {delta}
      </dd>
    </div>
  )
}

export function AgentCards({ agents, baseline, trend }: { agents: AgentCard[]; baseline: AgentTeamBaseline; trend: TrendBucket[] }) {
  if (!agents.length) return <p className="py-8 text-center text-sm text-muted">Sin actividad de agentes en el periodo.</p>
  return (
    <ul className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {agents.map(agent => (
        <li key={agent.id} className="flex min-w-0 flex-col gap-3.5 rounded-panel border border-line bg-surface/40 p-4 transition-colors hover:border-line-strong">
          <header className="flex items-center gap-3">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent/15 text-xs font-semibold text-accent ring-1 ring-inset ring-accent/25" aria-hidden="true">{initials(agent.name)}</span>
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-[14px] font-semibold text-fg">{agent.name}</h3>
              <p className="text-xs text-muted"><span className="data text-fg/85">{agent.tickets}</span> asignados en el periodo</p>
            </div>
            {agent.unanswered > 0 && (
              <span className="pill shrink-0 text-warn" title="Tickets activos sin primera atención">
                <AlertTriangle size={12} aria-hidden="true" />{agent.unanswered} sin atender
              </span>
            )}
          </header>

          <dl className="grid grid-cols-3 gap-2 border-y border-line py-2.5">
            <Metric label="Activos" value={agent.active} />
            <Metric label="Terminados" value={agent.completed} />
            <Metric label="Urgentes / altas" value={agent.urgentOrHigh} />
          </dl>

          <div>
            <div className="mb-2 flex items-baseline gap-2">
              <span className="text-xs text-muted">Puntaje</span>
              <span className={`data text-[22px] font-semibold leading-none ${scoreTone(agent.score.score)}`}>{agent.score.score === null ? '—' : Math.round(agent.score.score)}</span>
              <span className="text-[11px] text-muted">/ 100</span>
              <span className="ml-auto"><PointsDelta value={agent.score.score} team={baseline.score.score} /></span>
            </div>
            <ScoreBreakdown score={agent.score} team={baseline.score} />
            <ConfidenceNote score={agent.score} tickets={agent.tickets} />
          </div>

          {agent.tickets > 0 && <StatusBar statuses={agent.statuses} total={agent.tickets} />}

          <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5">
            <Metric label="1ª atención (mediana)" value={duration(agent.medianResponseMinutes)} delta={<Delta value={agent.medianResponseMinutes} team={baseline.medianResponseMinutes} />} />
            <Metric label="Resolución (mediana)" value={duration(agent.medianResolutionMinutes)} delta={<Delta value={agent.medianResolutionMinutes} team={baseline.medianResolutionMinutes} />} />
            <Metric label="Respuestas enviadas" value={agent.responsesSent} />
            <Metric label="Efectividad simple" value={`${Math.round(agent.completionRate)}%`} />
          </dl>

          <CompletedSparkline values={agent.completedTrend} trend={trend} />
        </li>
      ))}
    </ul>
  )
}
