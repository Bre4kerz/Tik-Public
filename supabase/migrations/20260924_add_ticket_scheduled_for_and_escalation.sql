/*
  Parte 2 del estado 'scheduled' ("Agendado") -- ver 20260923_add_ticket_status_scheduled_enum.sql.
*/

BEGIN;

ALTER TABLE public.support_tickets ADD COLUMN scheduled_for timestamptz;

CREATE OR REPLACE FUNCTION public.support_escalate_overdue_scheduled_tickets()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE public.support_tickets
  SET priority = 'urgent'
  WHERE status = 'scheduled'
    AND scheduled_for IS NOT NULL
    AND scheduled_for < now() - interval '24 hours'
    AND priority <> 'urgent';
END;
$$;

REVOKE ALL ON FUNCTION public.support_escalate_overdue_scheduled_tickets() FROM PUBLIC, anon, authenticated;

COMMIT;
