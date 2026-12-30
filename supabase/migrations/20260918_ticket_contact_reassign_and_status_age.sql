/*
  1) Reasignar el contacto (solicitante) de un ticket desde la interfaz
  2) El "color por tiempo" se restablece cada vez que cambia el estado
*/

BEGIN;

ALTER TABLE public.support_tickets ADD COLUMN status_changed_at timestamptz NOT NULL DEFAULT now();
UPDATE public.support_tickets SET status_changed_at = created_at;

CREATE OR REPLACE FUNCTION public.prepare_support_ticket_update()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.ticket_number IS DISTINCT FROM OLD.ticket_number
    OR NEW.client_id IS DISTINCT FROM OLD.client_id
    OR (
      NEW.requester_contact_id IS DISTINCT FROM OLD.requester_contact_id
      AND coalesce(current_setting('support.allow_contact_reassign', true), '') <> 'true'
    )
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR (
      pg_trigger_depth() = 1
      AND (
        NEW.last_activity_at IS DISTINCT FROM OLD.last_activity_at
        OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
        OR NEW.closed_at IS DISTINCT FROM OLD.closed_at
        OR NEW.status_changed_at IS DISTINCT FROM OLD.status_changed_at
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
  IF NEW.status IS DISTINCT FROM OLD.status THEN NEW.status_changed_at := now(); END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.support_reassign_ticket_contact(
  p_ticket_id uuid,
  p_contact_id uuid DEFAULT NULL,
  p_new_contact_name text DEFAULT NULL,
  p_new_contact_email text DEFAULT NULL,
  p_new_contact_phone text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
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

    IF normalized_email LIKE '%@empresa.example'
       OR EXISTS (SELECT 1 FROM public.support_members WHERE lower(email) = normalized_email) THEN
      RAISE EXCEPTION 'El correo % es de alguien interno de soporte -- no se puede registrar como contacto de un cliente', normalized_email USING ERRCODE = '22023';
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
$$;

REVOKE ALL ON FUNCTION public.support_reassign_ticket_contact(uuid, uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_reassign_ticket_contact(uuid, uuid, text, text, text) TO authenticated;

COMMIT;
