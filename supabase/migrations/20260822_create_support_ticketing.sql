/*
  Tik support ticketing MVP
*/

BEGIN;

CREATE TYPE public.support_member_role AS ENUM ('agent', 'supervisor');
CREATE TYPE public.support_ticket_status AS ENUM ('open', 'in_progress', 'waiting_customer', 'resolved', 'closed');
CREATE TYPE public.support_ticket_priority AS ENUM ('low', 'normal', 'high', 'urgent');
CREATE TYPE public.support_message_direction AS ENUM ('inbound', 'outbound', 'internal');
CREATE TYPE public.support_message_channel AS ENUM ('manual', 'email');
CREATE TYPE public.support_delivery_status AS ENUM ('received', 'draft', 'manual_confirmed', 'accepted', 'failed', 'unknown');
CREATE TYPE public.support_message_provider AS ENUM ('external_client', 'microsoft_graph');

CREATE TABLE public.support_members (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  email text NOT NULL,
  display_name text NOT NULL DEFAULT '',
  role public.support_member_role NOT NULL DEFAULT 'agent',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT support_members_email_check CHECK (length(btrim(email)) > 3)
);

CREATE UNIQUE INDEX support_members_email_key ON public.support_members (lower(email));

CREATE TABLE public.support_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.cmdb_clients(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  email text NOT NULL CHECK (email ~* '^[^[:space:]@]+@[^[:space:]@]+$'),
  phone text,
  is_active boolean NOT NULL DEFAULT true,
  created_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  updated_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, client_id)
);

CREATE UNIQUE INDEX support_contacts_client_email_key
  ON public.support_contacts (client_id, lower(email));

CREATE SEQUENCE public.support_ticket_number_seq;

CREATE TABLE public.support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number bigint NOT NULL UNIQUE DEFAULT nextval('public.support_ticket_number_seq'),
  client_id uuid NOT NULL REFERENCES public.cmdb_clients(id) ON DELETE RESTRICT,
  requester_contact_id uuid NOT NULL,
  subject text NOT NULL CHECK (length(btrim(subject)) > 0),
  status public.support_ticket_status NOT NULL DEFAULT 'open',
  priority public.support_ticket_priority NOT NULL DEFAULT 'normal',
  assignee_user_id uuid REFERENCES public.support_members(user_id) ON DELETE SET NULL,
  created_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  updated_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  closed_at timestamptz,
  CONSTRAINT support_ticket_requester_client_fk
    FOREIGN KEY (requester_contact_id, client_id)
    REFERENCES public.support_contacts(id, client_id)
    ON DELETE RESTRICT
);

CREATE TABLE public.support_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  direction public.support_message_direction NOT NULL,
  channel public.support_message_channel NOT NULL DEFAULT 'manual',
  subject text,
  body text NOT NULL CHECK (length(btrim(body)) > 0),
  sender_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  sender_contact_id uuid REFERENCES public.support_contacts(id) ON DELETE SET NULL,
  sender_email text,
  recipient_email text,
  delivery_status public.support_delivery_status,
  provider public.support_message_provider,
  provider_message_id text,
  recorded_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT support_message_shape_check CHECK (
    (
      direction = 'inbound'
      AND sender_user_id IS NULL
      AND sender_contact_id IS NOT NULL
      AND delivery_status = 'received'
    ) OR (
      direction = 'outbound'
      AND sender_user_id IS NOT NULL
      AND sender_contact_id IS NULL
      AND delivery_status IN ('draft', 'manual_confirmed', 'accepted', 'failed', 'unknown')
    ) OR (
      direction = 'internal'
      AND channel = 'manual'
      AND sender_user_id IS NOT NULL
      AND sender_contact_id IS NULL
      AND delivery_status IS NULL
      AND provider IS NULL
    )
  )
);

CREATE UNIQUE INDEX support_messages_provider_id_key
  ON public.support_messages (provider, provider_message_id)
  WHERE provider_message_id IS NOT NULL;

CREATE TABLE public.support_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.support_messages(id) ON DELETE CASCADE,
  storage_bucket text NOT NULL DEFAULT 'support-attachments' CHECK (storage_bucket = 'support-attachments'),
  storage_path text NOT NULL,
  original_filename text NOT NULL CHECK (length(btrim(original_filename)) > 0),
  mime_type text,
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0 AND size_bytes <= 10485760),
  uploaded_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (storage_bucket, storage_path)
);

CREATE TABLE public.support_ticket_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ticket_id uuid NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('ticket.created', 'ticket.updated')),
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX support_tickets_queue_idx ON public.support_tickets (status, priority, last_activity_at DESC);
CREATE INDEX support_tickets_client_idx ON public.support_tickets (client_id, created_at DESC);
CREATE INDEX support_tickets_assignee_idx ON public.support_tickets (assignee_user_id, status);
CREATE INDEX support_messages_ticket_idx ON public.support_messages (ticket_id, occurred_at);
CREATE INDEX support_events_ticket_idx ON public.support_ticket_events (ticket_id, created_at);
CREATE INDEX support_attachments_message_idx ON public.support_attachments (message_id);
CREATE INDEX support_contacts_client_idx ON public.support_contacts (client_id, is_active);

CREATE OR REPLACE FUNCTION public.support_is_member()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.support_members member
    WHERE member.user_id = auth.uid() AND member.is_active
  );
$$;

CREATE OR REPLACE FUNCTION public.support_is_supervisor()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.support_members member
    WHERE member.user_id = auth.uid()
      AND member.is_active
      AND member.role = 'supervisor'
  );
$$;

REVOKE ALL ON FUNCTION public.support_is_member() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.support_is_supervisor() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_is_member() TO authenticated;
GRANT EXECUTE ON FUNCTION public.support_is_supervisor() TO authenticated;

CREATE OR REPLACE FUNCTION public.protect_last_support_supervisor()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF OLD.role = 'supervisor' AND OLD.is_active AND (
    TG_OP = 'DELETE'
    OR (TG_OP = 'UPDATE' AND (NEW.role <> 'supervisor' OR NOT NEW.is_active))
  ) AND NOT EXISTS (
    SELECT 1 FROM public.support_members member
    WHERE member.user_id <> OLD.user_id
      AND member.role = 'supervisor'
      AND member.is_active
  ) THEN
    RAISE EXCEPTION 'No se puede desactivar o degradar al último supervisor activo' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER protect_last_support_supervisor
BEFORE UPDATE OR DELETE ON public.support_members
FOR EACH ROW EXECUTE FUNCTION public.protect_last_support_supervisor();

CREATE OR REPLACE FUNCTION public.prepare_support_ticket_update()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.ticket_number IS DISTINCT FROM OLD.ticket_number
    OR NEW.client_id IS DISTINCT FROM OLD.client_id
    OR NEW.requester_contact_id IS DISTINCT FROM OLD.requester_contact_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR (
      pg_trigger_depth() = 1
      AND (
        NEW.last_activity_at IS DISTINCT FROM OLD.last_activity_at
        OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
        OR NEW.closed_at IS DISTINCT FROM OLD.closed_at
      )
    ) THEN
    RAISE EXCEPTION 'No se pueden modificar los campos protegidos del ticket' USING ERRCODE = '42501';
  END IF;

  IF NEW.assignee_user_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.support_members member
    WHERE member.user_id = NEW.assignee_user_id AND member.is_active
  ) THEN
    RAISE EXCEPTION 'El responsable debe ser un miembro activo de soporte' USING ERRCODE = '23503';
  END IF;

  NEW.updated_at := now();
  NEW.updated_by_user_id := auth.uid();
  IF NEW.status = 'resolved' AND OLD.status <> 'resolved' THEN NEW.resolved_at := now(); END IF;
  IF NEW.status <> 'resolved' AND OLD.status = 'resolved' THEN NEW.resolved_at := NULL; END IF;
  IF NEW.status = 'closed' AND OLD.status <> 'closed' THEN NEW.closed_at := now(); END IF;
  IF NEW.status <> 'closed' AND OLD.status = 'closed' THEN NEW.closed_at := NULL; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER prepare_support_ticket_update
BEFORE UPDATE ON public.support_tickets
FOR EACH ROW EXECUTE FUNCTION public.prepare_support_ticket_update();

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

  IF event_changes <> '{}'::jsonb THEN
    INSERT INTO public.support_ticket_events (ticket_id, event_type, actor_user_id, changes)
    VALUES (NEW.id, 'ticket.updated', auth.uid(), event_changes);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER capture_support_ticket_event
AFTER INSERT OR UPDATE ON public.support_tickets
FOR EACH ROW EXECUTE FUNCTION public.capture_support_ticket_event();

CREATE OR REPLACE FUNCTION public.touch_ticket_from_message()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE public.support_tickets
  SET last_activity_at = GREATEST(last_activity_at, NEW.occurred_at),
      status = CASE WHEN NEW.direction = 'inbound' AND status = 'waiting_customer' THEN 'in_progress' ELSE status END
  WHERE id = NEW.ticket_id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER touch_ticket_from_message
AFTER INSERT ON public.support_messages
FOR EACH ROW EXECUTE FUNCTION public.touch_ticket_from_message();

CREATE OR REPLACE FUNCTION public.support_create_ticket(
  p_client_id uuid,
  p_contact_name text,
  p_contact_email text,
  p_contact_phone text DEFAULT NULL,
  p_subject text DEFAULT '',
  p_initial_body text DEFAULT '',
  p_priority public.support_ticket_priority DEFAULT 'normal',
  p_assignee_user_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  contact_row public.support_contacts;
  ticket_row public.support_tickets;
  message_row public.support_messages;
  normalized_email text := lower(btrim(p_contact_email));
BEGIN
  IF NOT public.support_is_member() THEN RAISE EXCEPTION 'Se requiere acceso a soporte' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cmdb_clients WHERE id = p_client_id) THEN RAISE EXCEPTION 'El cliente no existe' USING ERRCODE = '23503'; END IF;
  IF length(btrim(p_contact_name)) = 0 OR length(normalized_email) = 0 THEN RAISE EXCEPTION 'El contacto y su correo son obligatorios' USING ERRCODE = '22023'; END IF;
  IF length(btrim(p_subject)) = 0 OR length(btrim(p_initial_body)) = 0 THEN RAISE EXCEPTION 'El asunto y mensaje inicial son obligatorios' USING ERRCODE = '22023'; END IF;
  IF p_assignee_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.support_members WHERE user_id = p_assignee_user_id AND is_active) THEN RAISE EXCEPTION 'El responsable no está activo' USING ERRCODE = '23503'; END IF;

  SELECT * INTO contact_row FROM public.support_contacts
  WHERE client_id = p_client_id AND lower(email) = normalized_email
  LIMIT 1;

  IF contact_row.id IS NULL THEN
    INSERT INTO public.support_contacts (client_id, name, email, phone, created_by_user_id, updated_by_user_id)
    VALUES (p_client_id, btrim(p_contact_name), normalized_email, NULLIF(btrim(p_contact_phone), ''), auth.uid(), auth.uid())
    ON CONFLICT DO NOTHING
    RETURNING * INTO contact_row;
    IF contact_row.id IS NULL THEN
      SELECT * INTO contact_row FROM public.support_contacts
      WHERE client_id = p_client_id AND lower(email) = normalized_email LIMIT 1;
    END IF;
  ELSE
    UPDATE public.support_contacts
    SET name = btrim(p_contact_name), phone = COALESCE(NULLIF(btrim(p_contact_phone), ''), phone), is_active = true,
        updated_at = now(), updated_by_user_id = auth.uid()
    WHERE id = contact_row.id RETURNING * INTO contact_row;
  END IF;

  INSERT INTO public.support_tickets (client_id, requester_contact_id, subject, priority, assignee_user_id, created_by_user_id, updated_by_user_id)
  VALUES (p_client_id, contact_row.id, btrim(p_subject), p_priority, p_assignee_user_id, auth.uid(), auth.uid())
  RETURNING * INTO ticket_row;

  INSERT INTO public.support_messages (
    ticket_id, direction, channel, subject, body, sender_contact_id, sender_email,
    delivery_status, provider, recorded_by_user_id
  ) VALUES (
    ticket_row.id, 'inbound', 'manual', btrim(p_subject), btrim(p_initial_body), contact_row.id,
    contact_row.email, 'received', 'external_client', auth.uid()
  ) RETURNING * INTO message_row;

  RETURN jsonb_build_object(
    'ticket_id', ticket_row.id,
    'ticket_number', ticket_row.ticket_number,
    'initial_message_id', message_row.id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.support_add_manual_message(
  p_ticket_id uuid,
  p_direction public.support_message_direction,
  p_body text,
  p_occurred_at timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  ticket_row public.support_tickets;
  contact_row public.support_contacts;
  message_row public.support_messages;
BEGIN
  IF NOT public.support_is_member() THEN RAISE EXCEPTION 'Se requiere acceso a soporte' USING ERRCODE = '42501'; END IF;
  IF p_direction NOT IN ('inbound', 'internal') THEN RAISE EXCEPTION 'Sólo se permiten entradas y notas internas' USING ERRCODE = '22023'; END IF;
  IF length(btrim(p_body)) = 0 THEN RAISE EXCEPTION 'El mensaje no puede estar vacío' USING ERRCODE = '22023'; END IF;
  SELECT * INTO ticket_row FROM public.support_tickets WHERE id = p_ticket_id;
  IF ticket_row.id IS NULL THEN RAISE EXCEPTION 'El ticket no existe' USING ERRCODE = 'P0002'; END IF;

  IF p_direction = 'inbound' THEN
    SELECT * INTO contact_row FROM public.support_contacts WHERE id = ticket_row.requester_contact_id;
    INSERT INTO public.support_messages (ticket_id, direction, channel, body, sender_contact_id, sender_email, delivery_status, provider, recorded_by_user_id, occurred_at)
    VALUES (ticket_row.id, 'inbound', 'manual', btrim(p_body), contact_row.id, contact_row.email, 'received', 'external_client', auth.uid(), p_occurred_at)
    RETURNING * INTO message_row;
  ELSE
    INSERT INTO public.support_messages (ticket_id, direction, channel, body, sender_user_id, recorded_by_user_id, occurred_at)
    VALUES (ticket_row.id, 'internal', 'manual', btrim(p_body), auth.uid(), auth.uid(), p_occurred_at)
    RETURNING * INTO message_row;
  END IF;
  RETURN to_jsonb(message_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.support_create_outbound_draft(p_ticket_id uuid, p_body text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  ticket_row public.support_tickets;
  contact_row public.support_contacts;
  member_row public.support_members;
  message_row public.support_messages;
BEGIN
  IF NOT public.support_is_member() THEN RAISE EXCEPTION 'Se requiere acceso a soporte' USING ERRCODE = '42501'; END IF;
  IF length(btrim(p_body)) = 0 THEN RAISE EXCEPTION 'La respuesta no puede estar vacía' USING ERRCODE = '22023'; END IF;
  SELECT * INTO ticket_row FROM public.support_tickets WHERE id = p_ticket_id;
  IF ticket_row.id IS NULL THEN RAISE EXCEPTION 'El ticket no existe' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO contact_row FROM public.support_contacts WHERE id = ticket_row.requester_contact_id;
  SELECT * INTO member_row FROM public.support_members WHERE user_id = auth.uid() AND is_active;

  INSERT INTO public.support_messages (
    ticket_id, direction, channel, subject, body, sender_user_id, sender_email,
    recipient_email, delivery_status, provider, recorded_by_user_id
  ) VALUES (
    ticket_row.id, 'outbound', 'manual',
    format('Re: [TIK-%s] %s', lpad(ticket_row.ticket_number::text, 6, '0'), ticket_row.subject),
    btrim(p_body), auth.uid(), member_row.email, contact_row.email,
    'draft', 'external_client', auth.uid()
  ) RETURNING * INTO message_row;
  RETURN to_jsonb(message_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.support_confirm_outbound_sent(p_message_id uuid, p_wait_for_customer boolean DEFAULT true)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  ticket_id_value uuid;
BEGIN
  IF NOT public.support_is_member() THEN RAISE EXCEPTION 'Se requiere acceso a soporte' USING ERRCODE = '42501'; END IF;
  UPDATE public.support_messages
  SET delivery_status = 'manual_confirmed', occurred_at = now()
  WHERE id = p_message_id
    AND direction = 'outbound'
    AND delivery_status = 'draft'
    AND sender_user_id = auth.uid()
  RETURNING ticket_id INTO ticket_id_value;
  IF ticket_id_value IS NULL THEN RAISE EXCEPTION 'El borrador no existe o pertenece a otro agente' USING ERRCODE = '42501'; END IF;
  IF p_wait_for_customer THEN UPDATE public.support_tickets SET status = 'waiting_customer' WHERE id = ticket_id_value; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.support_authorize_member(
  p_email text,
  p_role public.support_member_role DEFAULT 'agent',
  p_display_name text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  user_row auth.users;
  member_row public.support_members;
BEGIN
  IF NOT public.support_is_supervisor() THEN RAISE EXCEPTION 'Se requiere el rol de supervisor' USING ERRCODE = '42501'; END IF;
  SELECT * INTO user_row FROM auth.users WHERE lower(email) = lower(btrim(p_email)) LIMIT 1;
  IF user_row.id IS NULL THEN RAISE EXCEPTION 'No existe una cuenta con ese correo en Supabase Auth' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO public.support_members (user_id, email, display_name, role, is_active)
  VALUES (
    user_row.id, lower(user_row.email),
    COALESCE(NULLIF(btrim(p_display_name), ''), NULLIF(user_row.raw_user_meta_data ->> 'full_name', ''), split_part(user_row.email, '@', 1)),
    p_role, true
  )
  ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email, display_name = EXCLUDED.display_name,
    role = EXCLUDED.role, is_active = true, updated_at = now()
  RETURNING * INTO member_row;
  RETURN to_jsonb(member_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.support_update_member(
  p_user_id uuid,
  p_role public.support_member_role,
  p_is_active boolean,
  p_display_name text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE member_row public.support_members;
BEGIN
  IF NOT public.support_is_supervisor() THEN RAISE EXCEPTION 'Se requiere el rol de supervisor' USING ERRCODE = '42501'; END IF;
  UPDATE public.support_members SET role = p_role, is_active = p_is_active,
    display_name = COALESCE(NULLIF(btrim(p_display_name), ''), display_name), updated_at = now()
  WHERE user_id = p_user_id RETURNING * INTO member_row;
  IF member_row.user_id IS NULL THEN RAISE EXCEPTION 'El miembro no existe' USING ERRCODE = 'P0002'; END IF;
  RETURN to_jsonb(member_row);
END;
$$;

REVOKE ALL ON FUNCTION public.support_create_ticket(uuid, text, text, text, text, text, public.support_ticket_priority, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.support_add_manual_message(uuid, public.support_message_direction, text, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.support_create_outbound_draft(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.support_confirm_outbound_sent(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.support_authorize_member(text, public.support_member_role, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.support_update_member(uuid, public.support_member_role, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_create_ticket(uuid, text, text, text, text, text, public.support_ticket_priority, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.support_add_manual_message(uuid, public.support_message_direction, text, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.support_create_outbound_draft(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.support_confirm_outbound_sent(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.support_authorize_member(text, public.support_member_role, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.support_update_member(uuid, public.support_member_role, boolean, text) TO authenticated;

ALTER TABLE public.support_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_ticket_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.support_members, public.support_contacts, public.support_tickets,
  public.support_messages, public.support_attachments, public.support_ticket_events FROM anon;
REVOKE ALL ON public.support_members, public.support_contacts, public.support_tickets,
  public.support_messages, public.support_attachments, public.support_ticket_events FROM authenticated;

GRANT SELECT ON public.support_members, public.support_contacts, public.support_messages,
  public.support_attachments, public.support_ticket_events TO authenticated;
GRANT SELECT, UPDATE ON public.support_tickets TO authenticated;
GRANT INSERT ON public.support_attachments TO authenticated;

CREATE POLICY "Support members read members" ON public.support_members FOR SELECT TO authenticated USING (public.support_is_member());
CREATE POLICY "Support members read contacts" ON public.support_contacts FOR SELECT TO authenticated USING (public.support_is_member());
CREATE POLICY "Support members read tickets" ON public.support_tickets FOR SELECT TO authenticated USING (public.support_is_member());
CREATE POLICY "Support members update tickets" ON public.support_tickets FOR UPDATE TO authenticated
  USING (public.support_is_member()) WITH CHECK (public.support_is_member());
CREATE POLICY "Support members read messages" ON public.support_messages FOR SELECT TO authenticated USING (public.support_is_member());
CREATE POLICY "Support members read attachments" ON public.support_attachments FOR SELECT TO authenticated USING (public.support_is_member());
CREATE POLICY "Support members register attachments" ON public.support_attachments FOR INSERT TO authenticated
  WITH CHECK (
    public.support_is_member()
    AND uploaded_by_user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.support_messages message
      WHERE message.id = message_id
        AND message.ticket_id::text = (storage.foldername(storage_path))[1]
        AND message.id::text = (storage.foldername(storage_path))[2]
    )
  );
CREATE POLICY "Support members read ticket events" ON public.support_ticket_events FOR SELECT TO authenticated USING (public.support_is_member());

DROP POLICY IF EXISTS "Support members read clients" ON public.cmdb_clients;
CREATE POLICY "Support members read clients" ON public.cmdb_clients FOR SELECT TO authenticated USING (public.support_is_member());

INSERT INTO public.support_members (user_id, email, display_name, role, is_active)
SELECT DISTINCT ON (user_account.id)
  user_account.id,
  lower(user_account.email),
  COALESCE(NULLIF(user_account.raw_user_meta_data ->> 'full_name', ''), split_part(user_account.email, '@', 1)),
  'supervisor'::public.support_member_role,
  true
FROM auth.users user_account
JOIN public.cmdb_user_roles cmdb_role
  ON cmdb_role.user_id = user_account.id
  OR (cmdb_role.user_id IS NULL AND lower(cmdb_role.user_email) = lower(user_account.email))
WHERE cmdb_role.role IN ('superuser', 'admin') AND user_account.email IS NOT NULL
ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email, display_name = EXCLUDED.display_name,
  role = 'supervisor', is_active = true, updated_at = now();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.support_members WHERE role = 'supervisor' AND is_active) THEN
    RAISE WARNING 'Tik was installed without a supervisor. Insert the first support_members row from the SQL editor.';
  END IF;
END;
$$;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'support-attachments', 'support-attachments', false, 10485760,
  ARRAY[
    'application/pdf', 'image/jpeg', 'image/png', 'image/gif', 'image/webp',
    'text/plain', 'text/csv', 'application/zip',
    'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]
)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Support members read files" ON storage.objects;
DROP POLICY IF EXISTS "Support members upload files" ON storage.objects;
DROP POLICY IF EXISTS "Support members clean orphan files" ON storage.objects;

CREATE POLICY "Support members read files" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'support-attachments' AND public.support_is_member());

CREATE POLICY "Support members upload files" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'support-attachments'
    AND public.support_is_member()
    AND EXISTS (
      SELECT 1 FROM public.support_messages message
      WHERE message.ticket_id::text = (storage.foldername(name))[1]
        AND message.id::text = (storage.foldername(name))[2]
    )
  );

CREATE POLICY "Support members clean orphan files" ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'support-attachments'
    AND public.support_is_member()
    AND owner_id = auth.uid()::text
    AND NOT EXISTS (
      SELECT 1 FROM public.support_attachments attachment
      WHERE attachment.storage_bucket = bucket_id AND attachment.storage_path = name
    )
  );

COMMIT;
