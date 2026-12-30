import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

type Tone = 'accent' | 'danger' | 'warn'

/** Un indicador. Va sin tarjeta propia: la sección que los agrupa es una sola hoja de vidrio (.panel). */
export function Kpi({ icon: Icon, label, value, hint, tone = 'accent', highlight = false, onClick }: { icon: LucideIcon; label: ReactNode; value: ReactNode; hint?: ReactNode; tone?: Tone; highlight?: boolean; onClick?: () => void }) {
  const valueTone = highlight && tone !== 'accent' ? (tone === 'danger' ? 'text-danger' : 'text-warn') : 'text-fg'
  const Wrapper = onClick ? 'button' : 'div'
  return (
    <Wrapper type={onClick ? 'button' : undefined} onClick={onClick} className={`min-w-0 rounded-control px-3 py-2.5 text-left ${onClick ? 'transition-colors hover:bg-raised/60' : ''}`}>
      <p className="flex items-center gap-1.5 text-xs text-muted"><Icon size={14} className="shrink-0" aria-hidden="true" /><span className="truncate">{label}</span></p>
      <p className={`mt-1.5 truncate text-[24px] font-semibold leading-none ${valueTone}`}>{value}</p>
      {hint && <p className="mt-1.5 truncate text-[11.5px] text-muted">{hint}</p>}
    </Wrapper>
  )
}
