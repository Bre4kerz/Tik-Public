-- Áreas de soporte: Servers y Helpdesk (2026-12-29).
--
-- Cada cuenta pertenece a una sola área y solo ve los tickets, correos en
-- triage, miembros y actividad de esa área -- todo por RLS, así la cola, las
-- métricas y el modo pantalla se separan sin cambiar sus consultas.
--
-- Área de un ticket nuevo (trigger set_support_ticket_area):
--   1. Correo: la que calculó outlook-sync (nivel L1 -> helpdesk, L2/L3 ->
--      servers; si la IA no está segura, la dirección a la que llegó, según
--      support_area_addresses). Llega por support_ingest_email_message_in_area.
--   2. Creado a mano o desde triage: el área de quien lo crea.
-- Mover un ticket de área: support_move_ticket_area (queda en el historial).

CREATE TYPE public.support_area AS ENUM ('servers', 'helpdesk');

ALTER TABLE public.support_members ADD COLUMN area public.support_area NOT NULL DEFAULT 'servers';
ALTER TABLE public.support_tickets
  ADD COLUMN area public.support_area NOT NULL DEFAULT 'servers',
  ADD COLUMN level smallint CHECK (level BETWEEN 1 AND 3);
ALTER TABLE public.support_email_intake ADD COLUMN area public.support_area NOT NULL DEFAULT 'servers';

-- Dirección de buzón -> área. Solo la lee outlook-sync (service role).
CREATE TABLE public.support_area_addresses (
  address text PRIMARY KEY CHECK (address = lower(btrim(address))),
  area public.support_area NOT NULL
);
ALTER TABLE public.support_area_addresses ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.support_my_area()
RETURNS public.support_area LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT member.area FROM public.support_members member
  WHERE member.user_id = auth.uid() AND member.is_active;
$$;
REVOKE ALL ON FUNCTION public.support_my_area() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_my_area() TO authenticated;

-- RLS por área -------------------------------------------------------------

DROP POLICY "Support members read tickets" ON public.support_tickets;
CREATE POLICY "Support members read tickets" ON public.support_tickets FOR SELECT TO authenticated
  USING (public.support_can_read() AND area = (SELECT public.support_my_area()));

DROP POLICY "Support members update tickets" ON public.support_tickets;
CREATE POLICY "Support members update tickets" ON public.support_tickets FOR UPDATE TO authenticated
  USING (public.support_is_member() AND area = (SELECT public.support_my_area()))
  WITH CHECK (public.support_is_member() AND area = (SELECT public.support_my_area()));

-- Mensajes, eventos y adjuntos: los del ticket que ya se puede leer.
DROP POLICY "Support members read messages" ON public.support_messages;
CREATE POLICY "Support members read messages" ON public.support_messages FOR SELECT TO authenticated
  USING (public.support_is_member() AND EXISTS (SELECT 1 FROM public.support_tickets t WHERE t.id = support_messages.ticket_id));

DROP POLICY "Support members read ticket events" ON public.support_ticket_events;
CREATE POLICY "Support members read ticket events" ON public.support_ticket_events FOR SELECT TO authenticated
  USING (public.support_is_member() AND EXISTS (SELECT 1 FROM public.support_tickets t WHERE t.id = support_ticket_events.ticket_id));

DROP POLICY "Support members read attachments" ON public.support_attachments;
CREATE POLICY "Support members read attachments" ON public.support_attachments FOR SELECT TO authenticated
  USING (public.support_is_member() AND EXISTS (SELECT 1 FROM public.support_messages m WHERE m.id = support_attachments.message_id));

DROP POLICY "Support members read files" ON storage.objects;
CREATE POLICY "Support members read files" ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'support-attachments'
    AND public.support_is_member()
    AND EXISTS (SELECT 1 FROM public.support_tickets t WHERE t.id::text = (storage.foldername(objects.name))[1])
  );

DROP POLICY "Support members read email intake" ON public.support_email_intake;
CREATE POLICY "Support members read email intake" ON public.support_email_intake FOR SELECT TO authenticated
  USING (public.support_is_member() AND area = (SELECT public.support_my_area()));

-- Miembros: el propio registro y los de la misma área (responsables, tarjetas de agente, Accesos).
DROP POLICY "Support members read members" ON public.support_members;
CREATE POLICY "Support members read members" ON public.support_members FOR SELECT TO authenticated
  USING (public.support_can_read() AND (user_id = auth.uid() OR area = (SELECT public.support_my_area())));

-- Área y nivel de un ticket nuevo ------------------------------------------

CREATE FUNCTION public.set_support_ticket_area()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  NEW.area := coalesce(
    NULLIF(current_setting('support.ticket_area', true), '')::public.support_area,
    public.support_my_area(),
    NEW.area
  );
  NEW.level := coalesce(NEW.level, NULLIF(current_setting('support.ticket_level', true), '')::smallint);
  RETURN NEW;
END;
$$;
CREATE TRIGGER set_support_ticket_area BEFORE INSERT ON public.support_tickets
  FOR EACH ROW EXECUTE FUNCTION public.set_support_ticket_area();

-- Mismos parámetros que support_ingest_email_message más el área y el nivel;
-- los deja en la transacción para el trigger de arriba.
CREATE FUNCTION public.support_ingest_email_message_in_area(
  p_area public.support_area,
  p_level smallint,
  p_sender_name text, p_sender_email text, p_subject text, p_body text, p_mailbox_id uuid, p_provider_message_id text,
  p_internet_message_id text DEFAULT NULL, p_conversation_id text DEFAULT NULL, p_in_reply_to text DEFAULT NULL,
  p_references_header text DEFAULT NULL, p_occurred_at timestamptz DEFAULT now(),
  p_priority public.support_ticket_priority DEFAULT 'normal', p_passes_classification boolean DEFAULT false,
  p_recommendation text DEFAULT NULL, p_recipient_emails text[] DEFAULT NULL, p_reopen boolean DEFAULT true
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  PERFORM set_config('support.ticket_area', p_area::text, true);
  PERFORM set_config('support.ticket_level', coalesce(p_level::text, ''), true);
  RETURN public.support_ingest_email_message(
    p_sender_name => p_sender_name, p_sender_email => p_sender_email, p_subject => p_subject, p_body => p_body,
    p_mailbox_id => p_mailbox_id, p_provider_message_id => p_provider_message_id,
    p_internet_message_id => p_internet_message_id, p_conversation_id => p_conversation_id,
    p_in_reply_to => p_in_reply_to, p_references_header => p_references_header, p_occurred_at => p_occurred_at,
    p_priority => p_priority, p_passes_classification => p_passes_classification,
    p_recommendation => p_recommendation, p_recipient_emails => p_recipient_emails, p_reopen => p_reopen
  );
END;
$$;
REVOKE ALL ON FUNCTION public.support_ingest_email_message_in_area FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.support_ingest_email_message_in_area TO service_role;

-- Mover de área ------------------------------------------------------------

-- Igual que antes, más la excepción support.area_move: al mover de área se
-- quita el responsable aunque lo haga un agente (el responsable es de la otra área).
CREATE OR REPLACE FUNCTION public.stamp_support_ticket_assignment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
BEGIN
  IF TG_OP = 'UPDATE'
    AND NEW.assignee_user_id IS DISTINCT FROM OLD.assignee_user_id
    AND auth.uid() IS NOT NULL
    AND NOT public.support_is_supervisor()
    AND coalesce(current_setting('support.area_move', true), '') <> 'true' THEN
    RAISE EXCEPTION 'Solo un supervisor puede cambiar el responsable del ticket' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT' OR NEW.assignee_user_id IS DISTINCT FROM OLD.assignee_user_id THEN
    IF NEW.assignee_user_id IS NULL THEN
      NEW.assigned_by_user_id := NULL;
      NEW.assigned_at := NULL;
    ELSE
      NEW.assigned_by_user_id := auth.uid();
      NEW.assigned_at := now();
    END IF;
  ELSE
    NEW.assigned_by_user_id := OLD.assigned_by_user_id;
    NEW.assigned_at := OLD.assigned_at;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE FUNCTION public.support_move_ticket_area(p_ticket_id uuid, p_area public.support_area)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF NOT public.support_is_member() THEN RAISE EXCEPTION 'Se requiere acceso a soporte' USING ERRCODE = '42501'; END IF;
  PERFORM set_config('support.area_move', 'true', true);
  UPDATE public.support_tickets
  SET area = p_area,
      level = CASE WHEN p_area = 'helpdesk' THEN 1 ELSE greatest(coalesce(level, 2), 2) END,
      assignee_user_id = NULL
  WHERE id = p_ticket_id AND area = public.support_my_area() AND area <> p_area;
  IF NOT FOUND THEN RAISE EXCEPTION 'El ticket no existe o ya está en esa área' USING ERRCODE = 'P0002'; END IF;
  PERFORM set_config('support.area_move', '', true);
END;
$$;
REVOKE ALL ON FUNCTION public.support_move_ticket_area(uuid, public.support_area) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_move_ticket_area(uuid, public.support_area) TO authenticated;

-- Historial: igual que antes, más área y nivel.
CREATE OR REPLACE FUNCTION public.capture_support_ticket_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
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
  IF NEW.area IS DISTINCT FROM OLD.area THEN event_changes := event_changes || jsonb_build_object('area', jsonb_build_object('from', OLD.area, 'to', NEW.area)); END IF;
  IF NEW.level IS DISTINCT FROM OLD.level THEN event_changes := event_changes || jsonb_build_object('level', jsonb_build_object('from', OLD.level, 'to', NEW.level)); END IF;
  IF NEW.resolution_note IS DISTINCT FROM OLD.resolution_note AND NEW.resolution_note IS NOT NULL THEN event_changes := event_changes || jsonb_build_object('resolution_note', jsonb_build_object('from', OLD.resolution_note, 'to', NEW.resolution_note)); END IF;

  IF event_changes <> '{}'::jsonb THEN
    INSERT INTO public.support_ticket_events (ticket_id, event_type, actor_user_id, changes)
    VALUES (NEW.id, 'ticket.updated', auth.uid(), event_changes);
  END IF;
  RETURN NEW;
END;
$function$;

-- Funciones que ya existían, ahora limitadas al área -----------------------

CREATE OR REPLACE FUNCTION public.support_needs_triage_count()
RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
BEGIN
  IF NOT public.support_can_read() THEN
    RAISE EXCEPTION 'Solo miembros de soporte' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT count(*)::integer FROM public.support_email_intake
          WHERE status = 'needs_triage' AND area = public.support_my_area());
END;
$function$;

CREATE OR REPLACE FUNCTION public.support_recent_activity(p_limit integer DEFAULT 30)
RETURNS TABLE(id bigint, kind text, ticket_id uuid, ticket_number bigint, subject text, client_name text, actor_name text, resolution_note text, created_at timestamp with time zone)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
BEGIN
  IF NOT public.support_can_read() THEN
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
  WHERE ticket.area = public.support_my_area()
    AND (
      event.event_type = 'ticket.created'
      OR (
        event.changes -> 'status' ->> 'to' IN ('resolved', 'closed')
        AND coalesce(event.changes -> 'status' ->> 'from', '') NOT IN ('resolved', 'closed')
      )
    )
  ORDER BY event.created_at DESC, event.id DESC
  LIMIT least(greatest(coalesce(p_limit, 30), 1), 100);
END;
$function$;

CREATE OR REPLACE FUNCTION public.support_bulk_set_status(p_ticket_ids uuid[], p_status text, p_resolution_note text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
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

  UPDATE public.support_tickets
  SET status = new_status,
      resolution_note = CASE
        WHEN status IN ('resolved', 'closed') THEN coalesce(resolution_note, p_resolution_note)
        ELSE p_resolution_note
      END
  WHERE id = ANY(p_ticket_ids) AND status <> new_status AND area = public.support_my_area();
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END;
$function$;

-- Un supervisor da de alta miembros en su propia área.
CREATE OR REPLACE FUNCTION public.support_authorize_member(p_email text, p_role public.support_member_role DEFAULT 'agent', p_display_name text DEFAULT '')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  user_row auth.users;
  member_row public.support_members;
BEGIN
  IF NOT public.support_is_supervisor() THEN RAISE EXCEPTION 'Se requiere el rol de supervisor' USING ERRCODE = '42501'; END IF;
  SELECT * INTO user_row FROM auth.users WHERE lower(email) = lower(btrim(p_email)) LIMIT 1;
  IF user_row.id IS NULL THEN RAISE EXCEPTION 'No existe una cuenta con ese correo en Supabase Auth' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO public.support_members (user_id, email, display_name, role, is_active, area)
  VALUES (
    user_row.id, lower(user_row.email),
    COALESCE(NULLIF(btrim(p_display_name), ''), NULLIF(user_row.raw_user_meta_data ->> 'full_name', ''), split_part(user_row.email, '@', 1)),
    p_role, true, public.support_my_area()
  )
  ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email, display_name = EXCLUDED.display_name,
    role = EXCLUDED.role, is_active = true, area = EXCLUDED.area, updated_at = now()
  RETURNING * INTO member_row;
  RETURN to_jsonb(member_row);
END;
$function$;

CREATE OR REPLACE FUNCTION public.support_update_member(p_user_id uuid, p_role public.support_member_role, p_is_active boolean, p_display_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE member_row public.support_members;
BEGIN
  IF NOT public.support_is_supervisor() THEN RAISE EXCEPTION 'Se requiere el rol de supervisor' USING ERRCODE = '42501'; END IF;
  UPDATE public.support_members SET role = p_role, is_active = p_is_active,
    display_name = COALESCE(NULLIF(btrim(p_display_name), ''), display_name), updated_at = now()
  WHERE user_id = p_user_id AND area = public.support_my_area() RETURNING * INTO member_row;
  IF member_row.user_id IS NULL THEN RAISE EXCEPTION 'El miembro no existe' USING ERRCODE = 'P0002'; END IF;
  RETURN to_jsonb(member_row);
END;
$function$;
