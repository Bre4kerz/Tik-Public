/*
  Bloquear que un correo interno (empresa.example / support_members) se registre
  como contacto de un cliente
*/

BEGIN;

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

  -- Guard: un correo interno (dominio propio o ya registrado como miembro de
  -- soporte) nunca debe registrarse como contacto de un cliente.
  IF normalized_email LIKE '%@empresa.example'
     OR EXISTS (SELECT 1 FROM public.support_members WHERE lower(email) = normalized_email) THEN
    RAISE EXCEPTION 'El correo % es de alguien interno de soporte -- no se puede registrar como contacto de un cliente', normalized_email USING ERRCODE = '22023';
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
$$;

COMMIT;
