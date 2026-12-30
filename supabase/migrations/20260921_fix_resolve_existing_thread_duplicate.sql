/*
  Bug real encontrado: resolver un correo de "hilo ya conocido" desde triage
  creaba un ticket DUPLICADO en vez de enlazarlo al ticket que ya existía
*/

BEGIN;

DROP FUNCTION IF EXISTS public.support_resolve_email_intake(uuid, uuid, public.support_ticket_priority, uuid);

CREATE OR REPLACE FUNCTION public.support_resolve_email_intake(
  p_intake_id uuid,
  p_client_id uuid DEFAULT NULL,
  p_priority public.support_ticket_priority DEFAULT 'normal',
  p_assignee_user_id uuid DEFAULT NULL,
  p_contact_name text DEFAULT NULL,
  p_contact_email text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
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
BEGIN
  IF NOT public.support_is_member() THEN RAISE EXCEPTION 'Se requiere acceso a soporte' USING ERRCODE = '42501'; END IF;

  SELECT * INTO intake_row FROM public.support_email_intake WHERE id = p_intake_id;
  IF intake_row.id IS NULL THEN RAISE EXCEPTION 'El correo no existe' USING ERRCODE = 'P0002'; END IF;
  IF intake_row.status <> 'needs_triage' THEN RAISE EXCEPTION 'Este correo ya no está pendiente de clasificar' USING ERRCODE = '22023'; END IF;
  IF intake_row.sender_email IS NULL THEN RAISE EXCEPTION 'Este correo no tiene remitente guardado' USING ERRCODE = '22023'; END IF;

  contact_name := coalesce(NULLIF(btrim(p_contact_name), ''), intake_row.sender_name);
  contact_email := coalesce(NULLIF(btrim(p_contact_email), ''), intake_row.sender_email);
  normalized_email := lower(contact_email);

  IF normalized_email LIKE '%@empresa.example'
     OR EXISTS (SELECT 1 FROM public.support_members WHERE lower(email) = normalized_email) THEN
    RAISE EXCEPTION 'El correo % es de alguien interno de soporte -- no se puede registrar como contacto de un cliente', normalized_email USING ERRCODE = '22023';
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
$$;

REVOKE ALL ON FUNCTION public.support_resolve_email_intake(uuid, uuid, public.support_ticket_priority, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_resolve_email_intake(uuid, uuid, public.support_ticket_priority, uuid, text, text) TO authenticated;

COMMIT;
