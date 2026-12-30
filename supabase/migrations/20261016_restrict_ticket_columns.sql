/*
  Campos sensibles del ticket protegidos en la base
*/

BEGIN;

REVOKE UPDATE ON public.support_tickets FROM authenticated;
GRANT UPDATE (status, priority, assignee_user_id, scheduled_for, subject) ON public.support_tickets TO authenticated;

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

  -- Nuevo (2026-10-16): el asunto solo lo cambia un supervisor. Sin sesión
  -- (auth.uid() nulo: service_role, cron) no aplica, para no frenar procesos
  -- del servidor.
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

COMMIT;
