/*
  Soporte interno: permitir correos @empresa.example como contactos de clientes
  INTERNOS, sin abrir el candado para clientes externos.
*/

BEGIN;

CREATE TABLE public.support_internal_clients (
  client_id uuid PRIMARY KEY REFERENCES public.cmdb_clients(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.support_internal_clients ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.support_internal_clients FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.support_internal_clients TO authenticated;

CREATE POLICY "Support members read internal clients" ON public.support_internal_clients
  FOR SELECT TO authenticated USING (public.support_is_member());

-- Agrega aquí el id (cmdb_clients) de tu propia empresa para atender soporte interno:
--   INSERT INTO public.support_internal_clients (client_id) VALUES ('<uuid>');

CREATE OR REPLACE FUNCTION public.support_is_internal_client(p_client_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.support_internal_clients WHERE client_id = p_client_id)
$$;

-- true = este correo NO puede registrarse como contacto de este cliente.
CREATE OR REPLACE FUNCTION public.support_contact_email_blocked(p_email text, p_client_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT (
      lower(btrim(p_email)) LIKE '%@empresa.example'
      OR EXISTS (SELECT 1 FROM public.support_members WHERE lower(email) = lower(btrim(p_email)))
    )
    AND NOT public.support_is_internal_client(p_client_id)
$$;

-- Solo las llaman las funciones SECURITY DEFINER de arriba (dueño postgres).
REVOKE ALL ON FUNCTION public.support_is_internal_client(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.support_contact_email_blocked(text, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.support_create_ticket(p_client_id uuid, p_contact_name text, p_contact_email text, p_contact_phone text DEFAULT NULL::text, p_subject text DEFAULT ''::text, p_initial_body text DEFAULT ''::text, p_priority support_ticket_priority DEFAULT 'normal'::support_ticket_priority, p_assignee_user_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  -- Guard: un correo interno (dominio propio o miembro de soporte) solo puede
  -- ser contacto de un cliente interno (support_internal_clients).
  IF public.support_contact_email_blocked(normalized_email, p_client_id) THEN
    RAISE EXCEPTION 'El correo % es interno -- solo puede registrarse como contacto de un cliente interno (p. ej. tu empresa)', normalized_email USING ERRCODE = '22023';
  END IF;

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
$function$;

CREATE OR REPLACE FUNCTION public.support_reassign_ticket_contact(p_ticket_id uuid, p_contact_id uuid DEFAULT NULL::uuid, p_new_contact_name text DEFAULT NULL::text, p_new_contact_email text DEFAULT NULL::text, p_new_contact_phone text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  ticket_row public.support_tickets;
  contact_row public.support_contacts;
  normalized_email text;
BEGIN
  IF NOT public.support_is_member() THEN RAISE EXCEPTION 'Se requiere acceso a soporte' USING ERRCODE = '42501'; END IF;

  SELECT * INTO ticket_row FROM public.support_tickets WHERE id = p_ticket_id;
  IF ticket_row.id IS NULL THEN RAISE EXCEPTION 'El ticket no existe' USING ERRCODE = 'P0002'; END IF;

  IF p_contact_id IS NOT NULL THEN
    SELECT * INTO contact_row FROM public.support_contacts WHERE id = p_contact_id AND client_id = ticket_row.client_id;
    IF contact_row.id IS NULL THEN
      RAISE EXCEPTION 'Ese contacto no pertenece al cliente de este ticket' USING ERRCODE = '23503';
    END IF;
  ELSE
    IF length(btrim(coalesce(p_new_contact_name, ''))) = 0 OR length(btrim(coalesce(p_new_contact_email, ''))) = 0 THEN
      RAISE EXCEPTION 'Selecciona un contacto existente o captura nombre y correo de uno nuevo' USING ERRCODE = '22023';
    END IF;
    normalized_email := lower(btrim(p_new_contact_email));

    IF public.support_contact_email_blocked(normalized_email, ticket_row.client_id) THEN
      RAISE EXCEPTION 'El correo % es interno -- solo puede registrarse como contacto de un cliente interno (p. ej. tu empresa)', normalized_email USING ERRCODE = '22023';
    END IF;

    SELECT * INTO contact_row FROM public.support_contacts
    WHERE client_id = ticket_row.client_id AND lower(email) = normalized_email
    LIMIT 1;

    IF contact_row.id IS NULL THEN
      INSERT INTO public.support_contacts (client_id, name, email, phone, created_by_user_id, updated_by_user_id)
      VALUES (ticket_row.client_id, btrim(p_new_contact_name), normalized_email, NULLIF(btrim(p_new_contact_phone), ''), auth.uid(), auth.uid())
      RETURNING * INTO contact_row;
    END IF;
  END IF;

  PERFORM set_config('support.allow_contact_reassign', 'true', true);
  UPDATE public.support_tickets SET requester_contact_id = contact_row.id WHERE id = p_ticket_id;

  RETURN jsonb_build_object(
    'ticket_id', ticket_row.id,
    'contact_id', contact_row.id,
    'contact_name', contact_row.name,
    'contact_email', contact_row.email
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.support_resolve_email_intake(p_intake_id uuid, p_client_id uuid DEFAULT NULL::uuid, p_priority support_ticket_priority DEFAULT 'normal'::support_ticket_priority, p_assignee_user_id uuid DEFAULT NULL::uuid, p_contact_name text DEFAULT NULL::text, p_contact_email text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  intake_row public.support_email_intake;
  sibling_row public.support_email_intake;
  ticket_row public.support_tickets;
  contact_row public.support_contacts;
  message_row public.support_messages;
  created jsonb;
  sibling_outcome jsonb;
  contact_name text;
  contact_email text;
  normalized_email text;
  target_client_id uuid;
BEGIN
  IF NOT public.support_is_member() THEN RAISE EXCEPTION 'Se requiere acceso a soporte' USING ERRCODE = '42501'; END IF;

  SELECT * INTO intake_row FROM public.support_email_intake WHERE id = p_intake_id;
  IF intake_row.id IS NULL THEN RAISE EXCEPTION 'El correo no existe' USING ERRCODE = 'P0002'; END IF;
  IF intake_row.status <> 'needs_triage' THEN RAISE EXCEPTION 'Este correo ya no está pendiente de clasificar' USING ERRCODE = '22023'; END IF;
  IF intake_row.sender_email IS NULL THEN RAISE EXCEPTION 'Este correo no tiene remitente guardado' USING ERRCODE = '22023'; END IF;

  contact_name := coalesce(NULLIF(btrim(p_contact_name), ''), intake_row.sender_name);
  contact_email := coalesce(NULLIF(btrim(p_contact_email), ''), intake_row.sender_email);
  normalized_email := lower(contact_email);

  -- El cliente destino es el del ticket ya enlazado, o el elegido a mano si es
  -- un hilo nuevo. Sin cliente todavía, la validación de más abajo pide uno.
  target_client_id := coalesce((SELECT client_id FROM public.support_tickets WHERE id = intake_row.ticket_id), p_client_id);
  IF target_client_id IS NOT NULL AND public.support_contact_email_blocked(normalized_email, target_client_id) THEN
    RAISE EXCEPTION 'El correo % es interno -- solo puede registrarse como contacto de un cliente interno (p. ej. tu empresa)', normalized_email USING ERRCODE = '22023';
  END IF;

  IF intake_row.ticket_id IS NOT NULL THEN
    -- Ya pertenece a un ticket existente -- agregar el mensaje ahí, nunca
    -- crear uno nuevo (eso duplicaría el ticket real). El cliente es el de
    -- ese ticket, no uno elegido a mano.
    SELECT * INTO ticket_row FROM public.support_tickets WHERE id = intake_row.ticket_id;
    IF ticket_row.id IS NULL THEN RAISE EXCEPTION 'El ticket enlazado a este correo ya no existe' USING ERRCODE = 'P0002'; END IF;

    SELECT * INTO contact_row FROM public.support_contacts
    WHERE client_id = ticket_row.client_id AND lower(email) = normalized_email
    LIMIT 1;

    IF contact_row.id IS NULL THEN
      INSERT INTO public.support_contacts (client_id, name, email, created_by_user_id, updated_by_user_id)
      VALUES (ticket_row.client_id, contact_name, normalized_email, auth.uid(), auth.uid())
      ON CONFLICT DO NOTHING
      RETURNING * INTO contact_row;
      IF contact_row.id IS NULL THEN
        SELECT * INTO contact_row FROM public.support_contacts
        WHERE client_id = ticket_row.client_id AND lower(email) = normalized_email LIMIT 1;
      END IF;
    END IF;

    INSERT INTO public.support_messages (
      ticket_id, direction, channel, subject, body, sender_contact_id, sender_email,
      delivery_status, provider, provider_message_id, mailbox_id, internet_message_id,
      conversation_id, recorded_by_user_id, occurred_at
    ) VALUES (
      ticket_row.id, 'inbound', 'email', intake_row.subject, intake_row.body, contact_row.id,
      contact_row.email, 'received', 'microsoft_graph', intake_row.provider_message_id, intake_row.mailbox_id,
      intake_row.internet_message_id, intake_row.conversation_id, NULL, coalesce(intake_row.received_at, now())
    ) RETURNING * INTO message_row;

    UPDATE public.support_email_intake
    SET status = 'imported', ticket_id = ticket_row.id, processed_at = now()
    WHERE id = p_intake_id;

    created := jsonb_build_object(
      'ticket_id', ticket_row.id, 'ticket_number', ticket_row.ticket_number,
      'message_id', message_row.id, 'is_new_ticket', false
    );
  ELSE
    -- Hilo genuinamente nuevo -- flujo original: sí hace falta elegir cliente.
    IF p_client_id IS NULL THEN
      RAISE EXCEPTION 'Selecciona un cliente' USING ERRCODE = '22023';
    END IF;

    created := public.support_create_ticket(
      p_client_id, contact_name, contact_email, NULL,
      intake_row.subject, intake_row.body, p_priority, p_assignee_user_id
    );

    UPDATE public.support_messages
    SET mailbox_id = intake_row.mailbox_id,
        provider = 'microsoft_graph',
        provider_message_id = intake_row.provider_message_id,
        internet_message_id = intake_row.internet_message_id,
        conversation_id = intake_row.conversation_id
    WHERE id = (created ->> 'initial_message_id')::uuid;

    -- ai_recommendation se calculó al clasificar (antes de saber que esto
    -- caería en triage) -- se traslada al ticket recién creado aquí, ya que
    -- support_create_ticket no lo conoce (es el mismo flujo genérico de
    -- "Nuevo ticket" manual, que nunca tiene una recomendación de por sí).
    IF NULLIF(btrim(coalesce(intake_row.ai_recommendation, '')), '') IS NOT NULL THEN
      UPDATE public.support_tickets
      SET ai_recommendation = intake_row.ai_recommendation
      WHERE id = (created ->> 'ticket_id')::uuid;
    END IF;

    UPDATE public.support_email_intake
    SET status = 'imported', ticket_id = (created ->> 'ticket_id')::uuid, processed_at = now()
    WHERE id = p_intake_id;
  END IF;

  -- Mismo hilo, mismo problema: cualquier otro correo pendiente de triage que
  -- llegó antes de que alguien resolviera este se agrega ahora al mismo ticket.
  FOR sibling_row IN
    SELECT * FROM public.support_email_intake
    WHERE mailbox_id = intake_row.mailbox_id
      AND id <> intake_row.id
      AND status = 'needs_triage'
      AND (
        (intake_row.conversation_id IS NOT NULL AND conversation_id = intake_row.conversation_id)
        OR (
          intake_row.conversation_id IS NULL
          AND regexp_replace(lower(btrim(subject)), '^(\s*(re|res|rv|fw|fwd)\s*:\s*)+', '')
              = regexp_replace(lower(btrim(intake_row.subject)), '^(\s*(re|res|rv|fw|fwd)\s*:\s*)+', '')
        )
      )
    ORDER BY received_at
  LOOP
    sibling_outcome := public.support_ingest_email_message(
      sibling_row.sender_name,
      sibling_row.sender_email,
      sibling_row.subject,
      sibling_row.body,
      sibling_row.mailbox_id,
      sibling_row.provider_message_id,
      sibling_row.internet_message_id,
      sibling_row.conversation_id,
      NULL,
      NULL,
      coalesce(sibling_row.received_at, now()),
      coalesce(sibling_row.suggested_priority, 'normal'),
      true
    );

    UPDATE public.support_email_intake
    SET status = (sibling_outcome ->> 'status')::public.support_email_intake_status,
        ticket_id = NULLIF(sibling_outcome ->> 'ticket_id', '')::uuid,
        processed_at = now()
    WHERE id = sibling_row.id;
  END LOOP;

  RETURN created;
END;
$function$;

CREATE OR REPLACE FUNCTION public.support_ingest_email_message(p_sender_name text, p_sender_email text, p_subject text, p_body text, p_mailbox_id uuid, p_provider_message_id text, p_internet_message_id text DEFAULT NULL::text, p_conversation_id text DEFAULT NULL::text, p_in_reply_to text DEFAULT NULL::text, p_references_header text DEFAULT NULL::text, p_occurred_at timestamp with time zone DEFAULT now(), p_priority support_ticket_priority DEFAULT 'normal'::support_ticket_priority, p_passes_classification boolean DEFAULT false, p_recommendation text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  normalized_email text := lower(btrim(p_sender_email));
  is_internal_sender boolean := lower(btrim(p_sender_email)) LIKE '%@empresa.example';
  matching_client_count int;
  resolved_client_id uuid;
  contact_row public.support_contacts;
  member_row public.support_members;
  ticket_row public.support_tickets;
  message_row public.support_messages;
  existing_ticket_id uuid;
  existing_message_row public.support_messages;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.support_mailboxes WHERE id = p_mailbox_id) THEN
    RAISE EXCEPTION 'El buzón no existe' USING ERRCODE = '23503';
  END IF;
  IF length(btrim(p_sender_name)) = 0 OR length(normalized_email) = 0 THEN
    RAISE EXCEPTION 'El remitente y su correo son obligatorios' USING ERRCODE = '22023';
  END IF;
  IF length(btrim(p_subject)) = 0 OR length(btrim(p_body)) = 0 THEN
    RAISE EXCEPTION 'El asunto y el cuerpo son obligatorios' USING ERRCODE = '22023';
  END IF;

  -- 0) Idempotencia: si este mensaje ya se insertó antes, no lo vuelvas a
  -- insertar -- regresa el mismo resultado. Acepta provider NULL para cubrir
  -- las notas internas creadas por la rama interna antes de esta migración.
  SELECT * INTO existing_message_row
  FROM public.support_messages
  WHERE provider_message_id = p_provider_message_id
    AND (provider = 'microsoft_graph' OR provider IS NULL)
  LIMIT 1;

  IF existing_message_row.id IS NOT NULL THEN
    SELECT * INTO ticket_row FROM public.support_tickets WHERE id = existing_message_row.ticket_id;
    RETURN jsonb_build_object(
      'status', 'imported',
      'reason', 'already_ingested',
      'ticket_id', ticket_row.id,
      'ticket_number', ticket_row.ticket_number,
      'message_id', existing_message_row.id,
      'is_new_ticket', false
    );
  END IF;

  -- 1) Hilo primero, antes de cualquier cosa relacionada a clasificación.
  IF p_conversation_id IS NOT NULL THEN
    SELECT ticket_id INTO existing_ticket_id
    FROM public.support_messages
    WHERE conversation_id = p_conversation_id AND mailbox_id = p_mailbox_id
    ORDER BY created_at DESC
    LIMIT 1;
  END IF;
  IF existing_ticket_id IS NULL THEN
    SELECT id INTO existing_ticket_id
    FROM public.support_tickets
    WHERE ticket_number = NULLIF(substring(p_subject FROM '\[TIK-0*([0-9]+)\]'), '')::bigint
    LIMIT 1;
  END IF;

  -- 1.5) Nadie reconoció el hilo por conversation_id ni folio -- último intento
  -- por asunto normalizado (p. ej. un reenvío a otra área, que rompe el
  -- conversation_id de Graph pero conserva el asunto). Contra tickets del
  -- mismo buzón que sigan abiertos, o que se hayan cerrado hace menos de un
  -- mes -- y solo si el remitente es contacto activo del mismo cliente del
  -- ticket, o un miembro de soporte activo (evita que un asunto genérico
  -- enlace por error con un ticket no relacionado de otro cliente).
  IF existing_ticket_id IS NULL THEN
    SELECT t.id INTO existing_ticket_id
    FROM public.support_tickets t
    WHERE (
        t.status NOT IN ('resolved', 'closed')
        OR t.status_changed_at >= now() - interval '1 month'
      )
      AND EXISTS (
        SELECT 1 FROM public.support_messages sm
        WHERE sm.ticket_id = t.id AND sm.mailbox_id = p_mailbox_id
      )
      AND (
        EXISTS (
          SELECT 1 FROM public.support_contacts c
          WHERE c.client_id = t.client_id AND lower(c.email) = normalized_email AND c.is_active
        )
        OR EXISTS (
          SELECT 1 FROM public.support_members m
          WHERE lower(m.email) = normalized_email AND m.is_active
        )
      )
      AND regexp_replace(lower(btrim(t.subject)), '^(\s*(re|res|rv|fw|fwd)\s*:\s*)+', '')
          = regexp_replace(lower(btrim(p_subject)), '^(\s*(re|res|rv|fw|fwd)\s*:\s*)+', '')
    ORDER BY t.last_activity_at DESC
    LIMIT 1;
  END IF;

  IF existing_ticket_id IS NOT NULL THEN
    SELECT * INTO ticket_row FROM public.support_tickets WHERE id = existing_ticket_id;

    -- Un ticket resuelto/cerrado que recibe un mensaje de seguimiento (por
    -- cualquiera de los 3 mecanismos de arriba) se reabre -- si no, el
    -- mensaje queda pegado en un ticket que la cola normal ya no muestra.
    IF ticket_row.status IN ('resolved', 'closed') THEN
      UPDATE public.support_tickets SET status = 'open' WHERE id = ticket_row.id;
      ticket_row.status := 'open';
    END IF;

    -- 1a) Nota interna automática: miembro de soporte activo, o remitente
    -- @empresa.example respondiendo en el ticket de un cliente EXTERNO. Va ANTES
    -- de la resolución de contacto para que un interno nunca quede como
    -- contacto de un cliente externo. En un ticket de un cliente interno
    -- (support_internal_clients) el solicitante interno es el "cliente": no
    -- entra aquí, sigue a 1b y su correo se registra como entrante normal.
    -- sender_user_id solo se llena si es miembro activo.
    IF EXISTS (
      SELECT 1 FROM public.support_members WHERE lower(email) = normalized_email AND is_active
    ) OR (is_internal_sender AND NOT public.support_is_internal_client(ticket_row.client_id)) THEN
      SELECT * INTO member_row FROM public.support_members
      WHERE lower(email) = normalized_email AND is_active LIMIT 1;

      INSERT INTO public.support_messages (
        ticket_id, direction, channel, subject, body, sender_user_id, sender_email,
        provider, provider_message_id, mailbox_id, internet_message_id, conversation_id,
        in_reply_to, references_header, recorded_by_user_id, occurred_at
      ) VALUES (
        ticket_row.id, 'internal', 'manual', btrim(p_subject), btrim(p_body),
        member_row.user_id, normalized_email,
        'microsoft_graph', p_provider_message_id, p_mailbox_id, p_internet_message_id, p_conversation_id,
        p_in_reply_to, p_references_header, NULL, p_occurred_at
      ) RETURNING * INTO message_row;

      RETURN jsonb_build_object(
        'status', 'imported', 'ticket_id', ticket_row.id, 'ticket_number', ticket_row.ticket_number,
        'message_id', message_row.id, 'is_new_ticket', false, 'as_internal_note', true
      );
    END IF;

    -- 1b) Remitente externo. Si ya es contacto de este cliente se usa tal cual
    -- (activo o no -- el hilo ya lo identificó, no hace falta pedir permiso);
    -- si no existe, se da de alta como contacto de ESE cliente y el correo se
    -- adjunta igual. Decisión explícita del usuario: una respuesta sobre un
    -- hilo conocido nunca vuelve a caer en revisión manual.
    SELECT * INTO contact_row FROM public.support_contacts
    WHERE client_id = ticket_row.client_id AND lower(email) = normalized_email
    ORDER BY is_active DESC, created_at
    LIMIT 1;

    IF contact_row.id IS NULL THEN
      INSERT INTO public.support_contacts (client_id, name, email, created_by_user_id, updated_by_user_id)
      VALUES (ticket_row.client_id, btrim(p_sender_name), normalized_email, NULL, NULL)
      ON CONFLICT DO NOTHING
      RETURNING * INTO contact_row;

      IF contact_row.id IS NULL THEN
        SELECT * INTO contact_row FROM public.support_contacts
        WHERE client_id = ticket_row.client_id AND lower(email) = normalized_email LIMIT 1;
      END IF;
    END IF;

    INSERT INTO public.support_messages (
      ticket_id, direction, channel, subject, body, sender_contact_id, sender_email,
      delivery_status, provider, provider_message_id, mailbox_id, internet_message_id,
      conversation_id, in_reply_to, references_header, recorded_by_user_id, occurred_at
    ) VALUES (
      ticket_row.id, 'inbound', 'email', btrim(p_subject), btrim(p_body), contact_row.id,
      contact_row.email, 'received', 'microsoft_graph', p_provider_message_id, p_mailbox_id,
      p_internet_message_id, p_conversation_id, p_in_reply_to, p_references_header, NULL, p_occurred_at
    ) RETURNING * INTO message_row;

    RETURN jsonb_build_object(
      'status', 'imported', 'ticket_id', ticket_row.id, 'ticket_number', ticket_row.ticket_number,
      'message_id', message_row.id, 'is_new_ticket', false
    );
  END IF;

  -- 2) Hilo nuevo -- aquí sí importa si pasó la clasificación de intención.
  IF NOT p_passes_classification THEN
    RETURN jsonb_build_object('status', 'needs_triage', 'reason', 'low_confidence_or_not_support_request');
  END IF;

  -- Resolución de cliente: solo por coincidencia exacta y única de contacto
  -- activo por correo. Un hilo nuevo sí exige remitente ya conocido -- aquí no
  -- hay ticket que dé el contexto del cliente, y adivinar sería peor.
  SELECT count(DISTINCT client_id) INTO matching_client_count
  FROM public.support_contacts
  WHERE lower(email) = normalized_email AND is_active;

  IF matching_client_count <> 1 THEN
    RETURN jsonb_build_object(
      'status', 'needs_triage',
      'reason', CASE WHEN matching_client_count = 0 THEN 'sender_unknown' ELSE 'sender_ambiguous' END
    );
  END IF;

  SELECT * INTO contact_row FROM public.support_contacts
  WHERE lower(email) = normalized_email AND is_active
  ORDER BY created_at LIMIT 1;
  resolved_client_id := contact_row.client_id;

  INSERT INTO public.support_tickets (client_id, requester_contact_id, subject, priority, ai_recommendation, created_by_user_id, updated_by_user_id)
  VALUES (resolved_client_id, contact_row.id, btrim(p_subject), p_priority, NULLIF(btrim(coalesce(p_recommendation, '')), ''), NULL, NULL)
  RETURNING * INTO ticket_row;

  INSERT INTO public.support_messages (
    ticket_id, direction, channel, subject, body, sender_contact_id, sender_email,
    delivery_status, provider, provider_message_id, mailbox_id, internet_message_id,
    conversation_id, in_reply_to, references_header, recorded_by_user_id, occurred_at
  ) VALUES (
    ticket_row.id, 'inbound', 'email', btrim(p_subject), btrim(p_body), contact_row.id,
    contact_row.email, 'received', 'microsoft_graph', p_provider_message_id, p_mailbox_id,
    p_internet_message_id, p_conversation_id, p_in_reply_to, p_references_header, NULL, p_occurred_at
  ) RETURNING * INTO message_row;

  RETURN jsonb_build_object(
    'status', 'imported', 'ticket_id', ticket_row.id, 'ticket_number', ticket_row.ticket_number,
    'message_id', message_row.id, 'is_new_ticket', true
  );
END;
$function$;

COMMIT;
