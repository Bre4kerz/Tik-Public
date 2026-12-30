-- Dos arreglos de "Registrar como enviado" (2026-12-29).

-- 1) Ya no reabre un ticket resuelto o cerrado (al reabrir se borraba la nota de solución).
CREATE OR REPLACE FUNCTION public.support_confirm_outbound_sent(p_message_id uuid, p_wait_for_customer boolean DEFAULT true)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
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
  IF p_wait_for_customer THEN
    UPDATE public.support_tickets SET status = 'waiting_customer'
    WHERE id = ticket_id_value AND status NOT IN ('resolved', 'closed');
  END IF;
END;
$function$;

-- 2) La respuesta que el sync lee de Enviados se une al borrador de Tik en vez de
-- quedar dos veces. Es la misma respuesta si es del mismo agente y ticket y el
-- correo empieza con el texto del borrador (la hora sola no basta: un agente
-- manda varios correos seguidos en un ticket).
CREATE OR REPLACE FUNCTION public.support_ingest_email_message_in_area(
  p_area public.support_area,
  p_level smallint,
  p_sender_name text, p_sender_email text, p_subject text, p_body text, p_mailbox_id uuid, p_provider_message_id text,
  p_internet_message_id text DEFAULT NULL, p_conversation_id text DEFAULT NULL, p_in_reply_to text DEFAULT NULL,
  p_references_header text DEFAULT NULL, p_occurred_at timestamptz DEFAULT now(),
  p_priority public.support_ticket_priority DEFAULT 'normal', p_passes_classification boolean DEFAULT false,
  p_recommendation text DEFAULT NULL, p_recipient_emails text[] DEFAULT NULL, p_reopen boolean DEFAULT true
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  outcome jsonb;
  sent public.support_messages;
  draft public.support_messages;
BEGIN
  PERFORM set_config('support.ticket_area', p_area::text, true);
  PERFORM set_config('support.ticket_level', coalesce(p_level::text, ''), true);
  outcome := public.support_ingest_email_message(
    p_sender_name => p_sender_name, p_sender_email => p_sender_email, p_subject => p_subject, p_body => p_body,
    p_mailbox_id => p_mailbox_id, p_provider_message_id => p_provider_message_id,
    p_internet_message_id => p_internet_message_id, p_conversation_id => p_conversation_id,
    p_in_reply_to => p_in_reply_to, p_references_header => p_references_header, p_occurred_at => p_occurred_at,
    p_priority => p_priority, p_passes_classification => p_passes_classification,
    p_recommendation => p_recommendation, p_recipient_emails => p_recipient_emails, p_reopen => p_reopen
  );
  IF (outcome ->> 'as_team_reply') IS DISTINCT FROM 'true' THEN RETURN outcome; END IF;

  SELECT * INTO sent FROM public.support_messages WHERE id = (outcome ->> 'message_id')::uuid;
  -- 'tik:start' es la marca que outlook-create-reply deja en los correos de texto plano.
  SELECT * INTO draft FROM public.support_messages m
  WHERE m.ticket_id = sent.ticket_id
    AND m.sender_user_id = sent.sender_user_id
    AND m.direction = 'outbound'
    AND m.provider_message_id IS NULL
    AND (m.delivery_status = 'draft' OR (
      m.delivery_status = 'manual_confirmed'
      AND m.occurred_at BETWEEN sent.occurred_at - interval '1 day' AND sent.occurred_at + interval '1 day'
    ))
    AND starts_with(
      regexp_replace(lower(sent.body), '\s+|tik:start', '', 'g'),
      left(regexp_replace(lower(m.body), '\s+', '', 'g'), 200)
    )
  ORDER BY m.created_at DESC
  LIMIT 1
  FOR UPDATE;
  IF draft.id IS NULL THEN RETURN outcome; END IF;

  -- Se conserva el borrador (tiene los adjuntos) con los datos del correo real.
  DELETE FROM public.support_messages WHERE id = sent.id;
  UPDATE public.support_messages
  SET channel = sent.channel, subject = sent.subject, body = sent.body, sender_email = sent.sender_email,
      recipient_email = sent.recipient_email, delivery_status = sent.delivery_status, provider = sent.provider,
      provider_message_id = sent.provider_message_id, mailbox_id = sent.mailbox_id,
      internet_message_id = sent.internet_message_id, conversation_id = sent.conversation_id,
      in_reply_to = sent.in_reply_to, references_header = sent.references_header, occurred_at = sent.occurred_at
  WHERE id = draft.id;

  -- Sin confirmar todavía: el envío real hace lo mismo que el botón.
  IF draft.delivery_status = 'draft' THEN
    UPDATE public.support_tickets SET status = 'waiting_customer'
    WHERE id = sent.ticket_id AND status NOT IN ('resolved', 'closed');
  END IF;
  RETURN outcome || jsonb_build_object('message_id', draft.id);
END;
$$;
