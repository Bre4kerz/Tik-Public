import type { LucideIcon } from 'lucide-react'

type Option<T extends string> = { value: T; label: string; icon?: LucideIcon; disabled?: boolean }

/** Grupo de botones excluyentes (control segmentado de DS) con aria-pressed. */
export function Segmented<T extends string>({ options, value, onChange, label, className = '' }: { options: Option<T>[]; value: T; onChange: (value: T) => void; label: string; className?: string }) {
  return (
    <div role="group" aria-label={label} className={`inline-flex rounded-control border border-line bg-bg/40 p-0.5 ${className}`}>
      {options.map(({ value: optionValue, label: optionLabel, icon: Icon, disabled }) => {
        const active = optionValue === value
        return (
          <button
            key={optionValue}
            type="button"
            aria-pressed={active}
            disabled={disabled}
            onClick={() => onChange(optionValue)}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-control px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${active ? 'bg-raised text-fg shadow-panel' : 'text-muted hover:text-fg'}`}
          >
            {Icon && <Icon size={13} aria-hidden="true" />}
            {optionLabel}
          </button>
        )
      })}
    </div>
  )
}
