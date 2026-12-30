import { useEffect } from 'react'

const CHECK_MS = 5 * 60_000

/** Script principal (/assets/index-<hash>.js) que referencia un index.html. */
export function entryScript(html: string): string | null {
  return html.match(/<script[^>]+src="([^"]*\/assets\/index-[^"]+\.js)"/)?.[1] ?? null
}

/**
 * Recarga la página cuando hay un despliegue nuevo. El modo pantalla corre días en
 * una TV sin que nadie lo recargue, así que sin esto se queda con el código viejo
 * (p. ej. seguía contando tiempo a los tickets en pausa después de corregirlo).
 * Compara el script principal del index.html publicado con el que está cargado.
 */
export function useReloadOnNewVersion() {
  useEffect(() => {
    if (!import.meta.env.PROD) return
    const loaded = [...document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')]
      .map(script => new URL(script.src).pathname)
      .find(path => /\/assets\/index-.+\.js$/.test(path))
    if (!loaded) return
    const check = async () => {
      try {
        const response = await fetch('/', { cache: 'no-store' })
        if (!response.ok) return
        const published = entryScript(await response.text())
        if (published && published !== loaded) window.location.reload()
      } catch { /* sin red: se vuelve a intentar en la siguiente vuelta */ }
    }
    const timer = window.setInterval(() => void check(), CHECK_MS)
    return () => window.clearInterval(timer)
  }, [])
}
