import { lazy, type ComponentType } from 'react'

// Cada pantalla se descarga en su propio archivo (/assets/Pagina-<hash>.js) y
// cada despliegue cambia esos nombres. Una pestaña abierta desde antes de un
// despliegue pide el archivo viejo, que ya no existe (Vercel responde con
// index.html), la carga falla y la app se quedaba en blanco. Ante ese error se
// recarga la página UNA vez: entra ya con la versión nueva.

const RELOAD_KEY = 'tik-chunk-reload-at'
const RELOAD_WINDOW_MS = 30_000

export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error)
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported|ChunkLoadError|Loading chunk|is not a valid JavaScript MIME type|Unable to preload CSS/i.test(message)
}

/** Recarga una sola vez cada 30 s (si vuelve a fallar enseguida, deja que se vea el error). */
export function reloadForNewVersion(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0)
    if (Date.now() - last < RELOAD_WINDOW_MS) return false
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
  } catch {
    // Sin sessionStorage no hay forma de evitar un ciclo: no se recarga.
    return false
  }
  window.location.reload()
  return true
}

/** Como React.lazy, pero si el archivo de la pantalla ya no existe recarga con la versión nueva. */
export function lazyPage<T extends ComponentType<object>>(loader: () => Promise<{ default: T }>) {
  return lazy(() => loader().catch((error: unknown) => {
    if (isChunkLoadError(error) && reloadForNewVersion()) {
      // La página se está recargando: no se resuelve para no pintar nada mientras.
      return new Promise<{ default: T }>(() => {})
    }
    throw error
  }))
}
