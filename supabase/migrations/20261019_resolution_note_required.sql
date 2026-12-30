/*
  Explicación de la solución obligatoria (parte 2 de 2)
*/

BEGIN;

CREATE OR REPLACE FUNCTION public.prepare_support_ticket_update()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  was_done boolean := OLD.status IN ('resolved', 'closed');
  is_done boolean := NEW.status IN ('resolved', 'closed');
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

  IF NEW.subject IS DISTINCT FROM OLD.subject
    AND auth.uid() IS NOT NULL
    AND NOT public.support_is_supervisor() THEN
    RAISE EXCEPTION 'Solo un supervisor puede cambiar el asunto del ticket' USING ERRCODE = '42501';
  END IF;

  IF NEW.assignee_user_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.support_members member
    WHERE member.user_id = NEW.assignee_user_id AND member.is_active
  ) THEN
    RAISE EXCEPTION 'El responsable debe ser un miembro activo de soporte' USING ERRCODE = '23503';
  END IF;

  NEW.resolution_note := NULLIF(btrim(NEW.resolution_note), '');
  IF is_done AND NOT was_done THEN
    IF auth.uid() IS NOT NULL AND char_length(coalesce(NEW.resolution_note, '')) < 10 THEN
      RAISE EXCEPTION 'Explica brevemente la solución (mínimo 10 caracteres) para cerrar o resolver el ticket' USING ERRCODE = '23514';
    END IF;
  ELSIF was_done AND NOT is_done THEN
    NEW.resolution_note := NULL;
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

DROP FUNCTION IF EXISTS public.support_bulk_set_status(uuid[], text);

COMMIT;
