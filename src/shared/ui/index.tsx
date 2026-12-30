/* oxlint-disable react/only-export-components -- este módulo agrupa a propósito los helpers y primitivas de UI compartidos */
import { useEffect, useState, type RefObject } from 'react'

export { Modal } from './Modal'
export { Alert, type AlertTone } from './Alert'
export { Field } from './Field'
export { PageHeader, PanelHeader } from './headers'
export { Kpi } from './Kpi'
export { Segmented } from './Segmented'
export { PriorityBadge, StatusBadge } from './badges'
export { priorityColor, statusColor } from './ticketColors'
export { EmptyState, ErrorState, LoadingScreen, Skeleton } from './states'
export { FileList } from './FileList'

const THEME_STORAGE_KEY = 'tik.theme'
export type Theme = 'dark' | 'light'

function readStoredTheme(): Theme {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

/** Tema oscuro/claro persistido en localStorage y reflejado en `<html data-theme>`. */
export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(readStoredTheme)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try { window.localStorage.setItem(THEME_STORAGE_KEY, theme) } catch { /* almacenamiento no disponible */ }
  }, [theme])

  return [theme, () => setTheme(current => (current === 'dark' ? 'light' : 'dark'))]
}

/** Ajusta la altura de un textarea a su contenido en cada cambio de `value`. */
export function useAutosizeTextarea(ref: RefObject<HTMLTextAreaElement | null>, value: string): void {
  useEffect(() => {
    const node = ref.current
    if (!node) return
    node.style.height = 'auto'
    node.style.height = `${node.scrollHeight}px`
  }, [ref, value])
}

/** Mensaje legible de un error atrapado en un `catch`, con un texto de respaldo. */
export function errorMessage(caught: unknown, fallback: string): string {
  return caught instanceof Error ? caught.message : fallback
}

export function formatDate(value: string, includeTime = true): string {
  return new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', ...(includeTime ? { timeStyle: 'short' as const } : {}) }).format(new Date(value))
}

export function relativeDate(value: string): string {
  const minutes = Math.floor((Date.now() - new Date(value).getTime()) / 60_000)
  if (minutes < 1) return 'Ahora'
  if (minutes < 60) return `Hace ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `Hace ${hours} h`
  const days = Math.floor(hours / 24)
  if (days < 7) return `Hace ${days} d`
  return formatDate(value, false)
}
