/*
  Una respuesta sobre un hilo conocido se adjunta al ticket aunque el remitente
  no esté dado de alta
*/

BEGIN;

ALTER TABLE public.support_messages DROP CONSTRAINT support_message_shape_check;

ALTER TABLE public.support_messages ADD CONSTRAINT support_message_shape_check CHECK (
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
    AND sender_contact_id IS NULL
    AND delivery_status IS NULL
    AND (sender_user_id IS NOT NULL OR sender_email IS NOT NULL)
  )
);

CREATE OR REPLACE FUNCTION public.support_ingest_email_message(
  p_sender_name text,
  p_sender_email text,
  p_subject text,
  p_body text,
  p_mailbox_id uuid,
  p_provider_message_id text,
  p_internet_message_id text DEFAULT NULL,
  p_conversation_id text DEFAULT NULL,
  p_in_reply_to text DEFAULT NULL,
  p_references_header text DEFAULT NULL,
  p_occurred_at timestamptz DEFAULT now(),
  p_priority public.support_ticket_priority DEFAULT 'normal',
  p_passes_classification boolean DEFAULT false,
  p_recommendation text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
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

    -- 1a) Remitente interno (miembro de soporte, o cualquier @empresa.example)
    -- -> nota interna automática. Va ANTES de la resolución de contacto para
    -- que un interno nunca termine registrado como contacto de un cliente
    -- (mismo criterio que el guard de 20260917). sender_user_id solo se llena
    -- si además es miembro activo; si no, queda el correo como identificación.
    IF is_internal_sender OR EXISTS (
      SELECT 1 FROM public.support_members WHERE lower(email) = normalized_email AND is_active
    ) THEN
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
$$;

-- Mismos privilegios que la versión anterior: exclusiva para la ingesta
-- automática (service_role), nunca desde el navegador.
REVOKE ALL ON FUNCTION public.support_ingest_email_message(text, text, text, text, uuid, text, text, text, text, text, timestamptz, public.support_ticket_priority, boolean, text) FROM PUBLIC, anon, authenticated;

COMMIT;
