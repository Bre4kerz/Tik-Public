/*
  Quién asignó el ticket (parte 1 de 2)
*/

BEGIN;

ALTER TABLE public.support_tickets
  ADD COLUMN assigned_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN assigned_at timestamptz;

CREATE OR REPLACE FUNCTION public.stamp_support_ticket_assignment()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.assignee_user_id IS DISTINCT FROM OLD.assignee_user_id THEN
    IF NEW.assignee_user_id IS NULL THEN
      NEW.assigned_by_user_id := NULL;
      NEW.assigned_at := NULL;
    ELSE
      NEW.assigned_by_user_id := auth.uid();
      NEW.assigned_at := now();
    END IF;
  ELSE
    -- Nadie más que este trigger las cambia.
    NEW.assigned_by_user_id := OLD.assigned_by_user_id;
    NEW.assigned_at := OLD.assigned_at;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER stamp_support_ticket_assignment
BEFORE INSERT OR UPDATE ON public.support_tickets
FOR EACH ROW EXECUTE FUNCTION public.stamp_support_ticket_assignment();

ALTER TABLE public.support_tickets DISABLE TRIGGER USER;

UPDATE public.support_tickets ticket
SET assigned_by_user_id = last_assignment.actor_user_id,
    assigned_at = last_assignment.created_at
FROM (
  SELECT DISTINCT ON (event.ticket_id) event.ticket_id, event.actor_user_id, event.created_at, event.changes -> 'assignee_user_id' ->> 'to' AS assignee
  FROM public.support_ticket_events event
  WHERE event.changes ? 'assignee_user_id'
  ORDER BY event.ticket_id, event.created_at DESC, event.id DESC
) last_assignment
WHERE last_assignment.ticket_id = ticket.id
  AND ticket.assignee_user_id IS NOT NULL
  AND last_assignment.assignee = ticket.assignee_user_id::text;

ALTER TABLE public.support_tickets ENABLE TRIGGER USER;

COMMIT;
