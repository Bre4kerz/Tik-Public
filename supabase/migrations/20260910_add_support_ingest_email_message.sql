/*
  Operación de ingesta atómica para el worker de correo (Fase 1, docs/correo.md)
*/

BEGIN;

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
  p_priority public.support_ticket_priority DEFAULT 'normal'
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  normalized_email text := lower(btrim(p_sender_email));
  matching_client_count int;
  resolved_client_id uuid;
  contact_row public.support_contacts;
  ticket_row public.support_tickets;
  message_row public.support_messages;
  existing_ticket_id uuid;
  is_new_ticket boolean := false;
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

  -- Resolución de cliente: únicamente contacto activo con coincidencia exacta y única.
  -- Nunca se adivina -- ver docs/correo.md "Identificación del cliente".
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

  -- Hilo: 1) conversationId dentro del mismo buzón, 2) folio [TIK-000123] en el asunto.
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

  IF existing_ticket_id IS NOT NULL THEN
    SELECT * INTO ticket_row FROM public.support_tickets WHERE id = existing_ticket_id;
    -- Si el hilo encontrado es de otro cliente, no se mezcla -- se trata como ticket nuevo.
    IF ticket_row.client_id IS DISTINCT FROM resolved_client_id THEN
      ticket_row := NULL;
    END IF;
  END IF;

  IF ticket_row.id IS NULL THEN
    is_new_ticket := true;
    INSERT INTO public.support_tickets (client_id, requester_contact_id, subject, priority, created_by_user_id, updated_by_user_id)
    VALUES (resolved_client_id, contact_row.id, btrim(p_subject), p_priority, NULL, NULL)
    RETURNING * INTO ticket_row;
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
    'status', 'imported',
    'ticket_id', ticket_row.id,
    'ticket_number', ticket_row.ticket_number,
    'message_id', message_row.id,
    'is_new_ticket', is_new_ticket
  );
END;
$$;

REVOKE ALL ON FUNCTION public.support_ingest_email_message(
  text, text, text, text, uuid, text, text, text, text, text, timestamptz, public.support_ticket_priority
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.support_ingest_email_message(
  text, text, text, text, uuid, text, text, text, text, text, timestamptz, public.support_ticket_priority
) TO service_role;

COMMIT;
