import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Search } from 'lucide-react'

export type GlassOption = { value: string; label: string }

function normalize(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/**
 * Desplegable con el vidrio de la barra lateral (un <select> nativo no se puede
 * estilizar). La lista va en un portal: los paneles tienen overflow-hidden y su
 * propio backdrop-filter, que recortarían la lista y anularían el desenfoque.
 */
export function GlassSelect({ value, options, onChange, label, placeholder = 'Elegir…', searchable, disabled = false, className = '' }: {
  value: string
  options: GlassOption[]
  onChange: (value: string) => void
  label: string
  placeholder?: string
  /** Por omisión, solo las listas de más de 8 opciones llevan buscador. */
  searchable?: boolean
  disabled?: boolean
  /** Clases extra del botón (tamaño, ancho, color de estado/prioridad). */
  className?: string
}) {
  const withSearch = searchable ?? options.length > 8
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [rect, setRect] = useState<{ left: number; top: number; width: number; maxHeight: number; above: boolean } | null>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const selected = options.find(option => option.value === value)
  const filtered = useMemo(() => {
    const needle = normalize(query.trim())
    return needle ? options.filter(option => normalize(option.label).includes(needle)) : options
  }, [options, query])

  const place = () => {
    const box = buttonRef.current?.getBoundingClientRect()
    if (!box) return
    const below = window.innerHeight - box.bottom - 12
    const above = box.top - 12
    const showAbove = below < 240 && above > below
    setRect({
      left: box.left,
      width: Math.max(box.width, 240),
      top: showAbove ? box.top - 6 : box.bottom + 6,
      maxHeight: Math.min(380, showAbove ? above : below),
      above: showAbove,
    })
  }

  const openList = () => {
    setQuery('')
    setActive(Math.max(0, options.findIndex(option => option.value === value)))
    place()
    setOpen(true)
  }
  const close = (refocus = true) => {
    setOpen(false)
    if (refocus) buttonRef.current?.focus()
  }
  const choose = (option: GlassOption | undefined) => {
    if (!option) return
    onChange(option.value)
    close()
  }

  useLayoutEffect(() => {
    if (!open) return
    if (withSearch) searchRef.current?.focus()
    else listRef.current?.focus()
  }, [open, withSearch])

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node
      if (!popupRef.current?.contains(target) && !buttonRef.current?.contains(target)) close(false)
    }
    const onMove = () => place()
    document.addEventListener('pointerdown', onPointer)
    window.addEventListener('resize', onMove)
    window.addEventListener('scroll', onMove, true)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('resize', onMove)
      window.removeEventListener('scroll', onMove, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }, [active, open])

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setActive(index => Math.min(filtered.length - 1, index + 1)) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(index => Math.max(0, index - 1)) }
    else if (event.key === 'Enter') { event.preventDefault(); choose(filtered[active]) }
    else if (event.key === 'Escape') { event.preventDefault(); close() }
    else if (event.key === 'Tab') close(false)
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`field flex items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-60 ${className}`}
        disabled={disabled}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? close() : openList())}
        onKeyDown={event => { if (!open && (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); openList() } }}
      >
        <span className={`truncate ${selected ? '' : 'text-muted'}`}>{selected?.label ?? placeholder}</span>
        <ChevronDown size={15} className={`shrink-0 text-muted transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open && rect && createPortal(
        <div
          ref={popupRef}
          className="glass-bar fixed z-50 flex flex-col overflow-hidden rounded-panel border border-line/60 shadow-[0_24px_60px_-20px_rgb(var(--c-shadow)/0.6)]"
          style={{ left: rect.left, width: rect.width, maxHeight: rect.maxHeight, ...(rect.above ? { bottom: window.innerHeight - rect.top } : { top: rect.top }) }}
          onKeyDown={onKeyDown}
        >
          {withSearch && (
            <label className="relative block border-b border-line/60 p-2">
              <Search size={14} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
              <input
                ref={searchRef}
                className="h-8 w-full rounded-control bg-transparent pl-7 pr-2 text-sm text-fg outline-none placeholder:text-muted"
                value={query}
                onChange={event => { setQuery(event.target.value); setActive(0) }}
                placeholder="Buscar…"
                aria-label={`Buscar en ${label}`}
              />
            </label>
          )}
          <ul ref={listRef} role="listbox" aria-label={label} tabIndex={-1} aria-activedescendant={filtered[active] ? `${label}-${active}` : undefined} className="min-h-0 flex-1 overflow-y-auto p-1.5 outline-none">
            {filtered.length === 0 && <li className="px-2.5 py-2 text-sm text-muted">Sin resultados</li>}
            {filtered.map((option, index) => {
              const isSelected = option.value === value
              return (
                <li
                  key={option.value || '__all'}
                  id={`${label}-${index}`}
                  data-index={index}
                  role="option"
                  aria-selected={isSelected}
                  className={`flex cursor-pointer items-center gap-2 rounded-control px-2.5 py-2 text-sm transition-colors ${index === active ? 'bg-accent/15 text-fg' : 'text-muted hover:bg-raised hover:text-fg'} ${isSelected ? 'font-medium text-fg' : ''}`}
                  onPointerEnter={() => setActive(index)}
                  onClick={() => choose(option)}
                >
                  <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  {isSelected && <Check size={14} className="shrink-0 text-accent" aria-hidden="true" />}
                </li>
              )
            })}
          </ul>
        </div>,
        document.body,
      )}
    </>
  )
}
