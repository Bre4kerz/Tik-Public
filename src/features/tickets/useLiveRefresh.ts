import { useEffect, useRef } from 'react'
import { supabase } from '../../lib/supabase'

/** Tabla a escuchar y, opcionalmente, un filtro de Realtime (p. ej. `id=eq.<uuid>`). */
export type LiveSource = { table: 'support_tickets' | 'support_email_intake' | 'support_messages' | 'support_ticket_events'; filter?: string }

const DEBOUNCE_MS = 800

/**
 * Llama a `onChange` cuando cambian las tablas indicadas (Supabase Realtime,
 * ver la migración 20261016_enable_support_realtime). Un correo nuevo dispara
 * varios inserts seguidos (intake, mensaje, ticket), así que las ráfagas se
 * agrupan en una sola llamada. Si el canal falla, no pasa nada: la pantalla
 * sigue funcionando con su carga manual.
 */
export function useLiveRefresh(name: string, sources: LiveSource[], onChange: () => void, { enabled = true }: { enabled?: boolean } = {}): void {
  // La última versión de onChange sin reabrir el canal en cada render.
  const onChangeRef = useRef(onChange)
  useEffect(() => { onChangeRef.current = onChange })
  // Clave estable: el canal solo se reabre si cambian las tablas o sus filtros.
  const sourcesKey = sources.map(source => `${source.table}:${source.filter ?? '*'}`).join('|')

  useEffect(() => {
    if (!enabled) return
    let timer: number | undefined
    const schedule = (payload: { table: string; eventType: string }) => {
      if (import.meta.env.DEV) console.info(`[tik:live] ${name}: ${payload.eventType} en ${payload.table}`)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => onChangeRef.current(), DEBOUNCE_MS)
    }
    const channel = supabase.channel(`live:${name}:${sourcesKey}`)
    for (const entry of sourcesKey.split('|')) {
      const [table, filter] = entry.split(':')
      channel.on('postgres_changes', { event: '*', schema: 'public', table, ...(filter !== '*' ? { filter } : {}) }, schedule)
    }
    // Lo que pase mientras el canal está caído (red, laptop suspendida) no llega
    // como evento: al reconectarse se recarga una vez para ponerse al día.
    let subscribedBefore = false
    channel.subscribe((status, error) => {
      if (import.meta.env.DEV) console.info(`[tik:live] ${name}: canal ${status}`, error ?? '')
      if (status !== 'SUBSCRIBED') return
      if (subscribedBefore) schedule({ table: '(reconexión)', eventType: 'RESYNC' })
      subscribedBefore = true
    })
    // Al volver a la pestaña también: el navegador puede pausar el socket en segundo plano.
    const onVisible = () => {
      if (document.visibilityState === 'visible') schedule({ table: '(pestaña visible)', eventType: 'RESYNC' })
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      void supabase.removeChannel(channel)
    }
  }, [name, sourcesKey, enabled])
}
