import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { fetchAssignmentAlert, fetchMyActiveCount, type AssignmentAlert } from './api'

const DEBOUNCE_MS = 800

type EventRow = {
  ticket_id: string
  event_type: 'ticket.created' | 'ticket.updated'
  actor_user_id: string | null
  changes: Record<string, { from: unknown; to: unknown } | undefined>
}

/**
 * Contador de "Mis tickets" y aviso cuando a alguien le asignan un ticket.
 * Vive en AppShell, así que funciona en cualquier pantalla de Tik. Escucha
 * los INSERT de support_ticket_events (Realtime): cada cambio de responsable o
 * de estado deja un evento, así que con eso basta para recontar. Si el
 * responsable nuevo soy yo y no fui yo quien lo asignó, salta el aviso.
 */
export function useMyAssignments(userId: string | undefined): { count: number | null; alert: AssignmentAlert | null; dismiss: () => void } {
  const [count, setCount] = useState<number | null>(null)
  const [alert, setAlert] = useState<AssignmentAlert | null>(null)
  const recountTimer = useRef<number | undefined>(undefined)

  const recount = useCallback(async () => {
    if (!userId) return
    try { setCount(await fetchMyActiveCount(userId)) } catch { /* el contador es secundario: se queda con el último */ }
  }, [userId])

  useEffect(() => {
    if (!userId) return
    // oxlint-disable-next-line react/set-state-in-effect -- carga inicial de Supabase
    void recount()
    const scheduleRecount = () => {
      window.clearTimeout(recountTimer.current)
      recountTimer.current = window.setTimeout(() => void recount(), DEBOUNCE_MS)
    }
    const channel = supabase.channel(`assignments:${userId}`)
    channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'support_ticket_events' }, payload => {
      scheduleRecount()
      const row = payload.new as EventRow
      if (row.changes?.assignee_user_id?.to !== userId || row.actor_user_id === userId) return
      fetchAssignmentAlert(row.ticket_id, row.actor_user_id).then(setAlert).catch(() => { /* sin aviso, el contador sí sube */ })
    })
    // Igual que useLiveRefresh: al reconectarse o volver a la pestaña, recontar.
    let subscribedBefore = false
    channel.subscribe(status => {
      if (status !== 'SUBSCRIBED') return
      if (subscribedBefore) scheduleRecount()
      subscribedBefore = true
    })
    const onVisible = () => { if (document.visibilityState === 'visible') scheduleRecount() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearTimeout(recountTimer.current)
      document.removeEventListener('visibilitychange', onVisible)
      void supabase.removeChannel(channel)
    }
  }, [userId, recount])

  return { count, alert, dismiss: useCallback(() => setAlert(null), []) }
}
