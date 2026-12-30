/*
  Fix: mensaje ancla sin mailbox_id/conversation_id -> merge de hilo no encontraba nada
*/

BEGIN;

CREATE OR REPLACE FUNCTION public.support_resolve_email_intake(
  p_intake_id uuid,
  p_client_id uuid,
  p_priority public.support_ticket_priority DEFAULT 'normal',
  p_assignee_user_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  intake_row public.support_email_intake;
  sibling_row public.support_email_intake;
  created jsonb;
  sibling_outcome jsonb;
BEGIN
  IF NOT public.support_is_member() THEN RAISE EXCEPTION 'Se requiere acceso a soporte' USING ERRCODE = '42501'; END IF;

  SELECT * INTO intake_row FROM public.support_email_intake WHERE id = p_intake_id;
  IF intake_row.id IS NULL THEN RAISE EXCEPTION 'El correo no existe' USING ERRCODE = 'P0002'; END IF;
  IF intake_row.status <> 'needs_triage' THEN RAISE EXCEPTION 'Este correo ya no está pendiente de clasificar' USING ERRCODE = '22023'; END IF;
  IF intake_row.sender_email IS NULL THEN RAISE EXCEPTION 'Este correo no tiene remitente guardado' USING ERRCODE = '22023'; END IF;

  created := public.support_create_ticket(
    p_client_id,
    intake_row.sender_name,
    intake_row.sender_email,
    NULL,
    intake_row.subject,
    intake_row.body,
    p_priority,
    p_assignee_user_id
  );

  -- support_create_ticket no conoce campos de correo -- se los agregamos al
  -- mensaje inicial para que el merge de hermanos (abajo) y cualquier reproceso
  -- futuro de outlook-sync reconozcan este mensaje como el correo original.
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

  -- Mismo hilo, mismo problema: cualquier otro correo pendiente de triage que
  -- llegó antes de que alguien resolviera el mensaje original se agrega ahora
  -- al ticket recién creado, en vez de quedarse suelto y sin relación aparente.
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

REVOKE ALL ON FUNCTION public.support_resolve_email_intake(uuid, uuid, public.support_ticket_priority, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_resolve_email_intake(uuid, uuid, public.support_ticket_priority, uuid) TO authenticated;

COMMIT;
