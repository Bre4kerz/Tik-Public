/*
  Solo un supervisor cambia el responsable de un ticket (parte 2 de 2)
*/

BEGIN;

CREATE OR REPLACE FUNCTION public.stamp_support_ticket_assignment()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND NEW.assignee_user_id IS DISTINCT FROM OLD.assignee_user_id
    AND auth.uid() IS NOT NULL
    AND NOT public.support_is_supervisor() THEN
    RAISE EXCEPTION 'Solo un supervisor puede cambiar el responsable del ticket' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT' OR NEW.assignee_user_id IS DISTINCT FROM OLD.assignee_user_id THEN
    IF NEW.assignee_user_id IS NULL THEN
      NEW.assigned_by_user_id := NULL;
      NEW.assigned_at := NULL;
    ELSE
      NEW.assigned_by_user_id := auth.uid();
      NEW.assigned_at := now();
    END IF;
  ELSE
    NEW.assigned_by_user_id := OLD.assigned_by_user_id;
    NEW.assigned_at := OLD.assigned_at;
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
