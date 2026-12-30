/*
  Explicación de la solución al cerrar/resolver + feed de actividad (parte 1 de 2)
*/

BEGIN;

ALTER TABLE public.support_tickets ADD COLUMN resolution_note text;

GRANT UPDATE (resolution_note) ON public.support_tickets TO authenticated;

CREATE OR REPLACE FUNCTION public.prepare_support_ticket_update()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  was_done boolean := OLD.status IN ('resolved', 'closed');
  is_done boolean := NEW.status IN ('resolved', 'closed');
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.ticket_number IS DISTINCT FROM OLD.ticket_number
    OR NEW.client_id IS DISTINCT FROM OLD.client_id
    OR (
      NEW.requester_contact_id IS DISTINCT FROM OLD.requester_contact_id
      AND coalesce(current_setting('support.allow_contact_reassign', true), '') <> 'true'
    )
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR (
      pg_trigger_depth() = 1
      AND (
        NEW.last_activity_at IS DISTINCT FROM OLD.last_activity_at
        OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
        OR NEW.closed_at IS DISTINCT FROM OLD.closed_at
        OR NEW.status_changed_at IS DISTINCT FROM OLD.status_changed_at
      )
    ) THEN
    RAISE EXCEPTION 'No se pueden modificar los campos protegidos del ticket' USING ERRCODE = '42501';
  END IF;

  IF NEW.subject IS DISTINCT FROM OLD.subject
    AND auth.uid() IS NOT NULL
    AND NOT public.support_is_supervisor() THEN
    RAISE EXCEPTION 'Solo un supervisor puede cambiar el asunto del ticket' USING ERRCODE = '42501';
  END IF;

  IF NEW.assignee_user_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.support_members member
    WHERE member.user_id = NEW.assignee_user_id AND member.is_active
  ) THEN
    RAISE EXCEPTION 'El responsable debe ser un miembro activo de soporte' USING ERRCODE = '23503';
  END IF;

  -- Nuevo (2026-10-19): explicación de la solución. Se vuelve obligatoria en
  -- 20261019_resolution_note_required.sql.
  NEW.resolution_note := NULLIF(btrim(NEW.resolution_note), '');
  IF was_done AND NOT is_done THEN
    NEW.resolution_note := NULL;
  END IF;

  NEW.updated_at := now();
  NEW.updated_by_user_id := auth.uid();
  IF NEW.status = 'resolved' AND OLD.status <> 'resolved' THEN NEW.resolved_at := now(); END IF;
  IF NEW.status <> 'resolved' AND OLD.status = 'resolved' THEN NEW.resolved_at := NULL; END IF;
  IF NEW.status = 'closed' AND OLD.status <> 'closed' THEN NEW.closed_at := now(); END IF;
  IF NEW.status <> 'closed' AND OLD.status = 'closed' THEN NEW.closed_at := NULL; END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN NEW.status_changed_at := now(); END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.capture_support_ticket_event()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  event_changes jsonb := '{}'::jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.support_ticket_events (ticket_id, event_type, actor_user_id, changes)
    VALUES (NEW.id, 'ticket.created', auth.uid(), jsonb_build_object(
      'status', jsonb_build_object('from', NULL, 'to', NEW.status),
      'priority', jsonb_build_object('from', NULL, 'to', NEW.priority),
      'assignee_user_id', jsonb_build_object('from', NULL, 'to', NEW.assignee_user_id)
    ));
    RETURN NEW;
  END IF;

  IF NEW.subject IS DISTINCT FROM OLD.subject THEN event_changes := event_changes || jsonb_build_object('subject', jsonb_build_object('from', OLD.subject, 'to', NEW.subject)); END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN event_changes := event_changes || jsonb_build_object('status', jsonb_build_object('from', OLD.status, 'to', NEW.status)); END IF;
  IF NEW.priority IS DISTINCT FROM OLD.priority THEN event_changes := event_changes || jsonb_build_object('priority', jsonb_build_object('from', OLD.priority, 'to', NEW.priority)); END IF;
  IF NEW.assignee_user_id IS DISTINCT FROM OLD.assignee_user_id THEN event_changes := event_changes || jsonb_build_object('assignee_user_id', jsonb_build_object('from', OLD.assignee_user_id, 'to', NEW.assignee_user_id)); END IF;
  IF NEW.requester_contact_id IS DISTINCT FROM OLD.requester_contact_id THEN event_changes := event_changes || jsonb_build_object('requester_contact_id', jsonb_build_object('from', OLD.requester_contact_id, 'to', NEW.requester_contact_id)); END IF;
  -- Nuevo (2026-10-19): solo cuando se escribe una nota (no cuando se limpia
  -- al reabrir), para que el historial guarde cada explicación.
  IF NEW.resolution_note IS DISTINCT FROM OLD.resolution_note AND NEW.resolution_note IS NOT NULL THEN event_changes := event_changes || jsonb_build_object('resolution_note', jsonb_build_object('from', OLD.resolution_note, 'to', NEW.resolution_note)); END IF;

  IF event_changes <> '{}'::jsonb THEN
    INSERT INTO public.support_ticket_events (ticket_id, event_type, actor_user_id, changes)
    VALUES (NEW.id, 'ticket.updated', auth.uid(), event_changes);
  END IF;
  RETURN NEW;
END;
$$;

-- Sobrecarga con la explicación. La de dos parámetros la sigue usando el
-- frontend publicado hasta el despliegue; la parte 2 la quita.
CREATE OR REPLACE FUNCTION public.support_bulk_set_status(p_ticket_ids uuid[], p_status text, p_resolution_note text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  changed integer;
  new_status public.support_ticket_status;
BEGIN
  IF NOT public.support_is_supervisor() THEN
    RAISE EXCEPTION 'Solo un supervisor puede cerrar o resolver tickets en masa' USING ERRCODE = '42501';
  END IF;
  IF p_status NOT IN ('resolved', 'closed') THEN
    RAISE EXCEPTION 'Estado no permitido para la acción masiva: %', p_status USING ERRCODE = '22023';
  END IF;
  IF p_ticket_ids IS NULL OR cardinality(p_ticket_ids) = 0 THEN
    RETURN 0;
  END IF;
  IF cardinality(p_ticket_ids) > 500 THEN
    RAISE EXCEPTION 'Se pueden cambiar hasta 500 tickets por vez' USING ERRCODE = '22023';
  END IF;

  new_status := p_status::public.support_ticket_status;

  -- El trigger valida la nota en los que salen de la cola; los que ya estaban
  -- resueltos/cerrados conservan la suya y solo toman esta si no tenían.
  UPDATE public.support_tickets
  SET status = new_status,
      resolution_note = CASE
        WHEN status IN ('resolved', 'closed') THEN coalesce(resolution_note, p_resolution_note)
        ELSE p_resolution_note
      END
  WHERE id = ANY(p_ticket_ids) AND status <> new_status;
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END;
$$;

REVOKE ALL ON FUNCTION public.support_bulk_set_status(uuid[], text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_bulk_set_status(uuid[], text, text) TO authenticated;

-- Banner de actividad: tickets nuevos y tickets que salieron de la cola.
-- Pasar de resuelto a cerrado no cuenta (ya se anunció al resolverse).
CREATE OR REPLACE FUNCTION public.support_recent_activity(p_limit integer DEFAULT 30)
RETURNS TABLE (
  id bigint,
  kind text,
  ticket_id uuid,
  ticket_number bigint,
  subject text,
  client_name text,
  actor_name text,
  resolution_note text,
  created_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT public.support_is_member() THEN
    RAISE EXCEPTION 'Solo miembros de soporte' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    event.id,
    CASE WHEN event.event_type = 'ticket.created' THEN 'created' ELSE event.changes -> 'status' ->> 'to' END,
    ticket.id,
    ticket.ticket_number,
    ticket.subject,
    client.name,
    NULLIF(coalesce(NULLIF(member.display_name, ''), member.email), ''),
    event.changes -> 'resolution_note' ->> 'to',
    event.created_at
  FROM public.support_ticket_events event
  JOIN public.support_tickets ticket ON ticket.id = event.ticket_id
  LEFT JOIN public.cmdb_clients client ON client.id = ticket.client_id
  LEFT JOIN public.support_members member ON member.user_id = event.actor_user_id
  WHERE event.event_type = 'ticket.created'
     OR (
       event.changes -> 'status' ->> 'to' IN ('resolved', 'closed')
       AND coalesce(event.changes -> 'status' ->> 'from', '') NOT IN ('resolved', 'closed')
     )
  ORDER BY event.created_at DESC, event.id DESC
  LIMIT least(greatest(coalesce(p_limit, 30), 1), 100);
END;
$$;

REVOKE ALL ON FUNCTION public.support_recent_activity(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_recent_activity(integer) TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'support_ticket_events'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.support_ticket_events;
  END IF;
END;
$$;

COMMIT;
