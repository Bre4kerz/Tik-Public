/*
  Contenido crudo + resolución manual de correos en triage
*/

BEGIN;

ALTER TABLE public.support_email_intake
  ADD COLUMN sender_name text,
  ADD COLUMN sender_email text,
  ADD COLUMN subject text,
  ADD COLUMN body text,
  ADD COLUMN suggested_priority public.support_ticket_priority;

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
  created jsonb;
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

  UPDATE public.support_email_intake
  SET status = 'imported', ticket_id = (created ->> 'ticket_id')::uuid, processed_at = now()
  WHERE id = p_intake_id;

  RETURN created;
END;
$$;

REVOKE ALL ON FUNCTION public.support_resolve_email_intake(uuid, uuid, public.support_ticket_priority, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_resolve_email_intake(uuid, uuid, public.support_ticket_priority, uuid) TO authenticated;

COMMIT;
