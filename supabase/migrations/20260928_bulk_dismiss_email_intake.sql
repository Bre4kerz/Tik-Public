/*
  Descartar correos de triage por volumen, desde la cola principal
*/

BEGIN;

CREATE OR REPLACE FUNCTION public.support_dismiss_email_intakes(p_intake_ids uuid[])
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  dismissed_count integer;
BEGIN
  IF NOT public.support_is_member() THEN RAISE EXCEPTION 'Se requiere acceso a soporte' USING ERRCODE = '42501'; END IF;
  IF p_intake_ids IS NULL OR cardinality(p_intake_ids) = 0 THEN RETURN 0; END IF;

  WITH dismissed AS (
    UPDATE public.support_email_intake
    SET status = 'ignored', processed_at = now()
    WHERE id = ANY(p_intake_ids) AND status = 'needs_triage'
    RETURNING id
  )
  SELECT count(*) INTO dismissed_count FROM dismissed;

  RETURN dismissed_count;
END;
$$;

REVOKE ALL ON FUNCTION public.support_dismiss_email_intakes(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_dismiss_email_intakes(uuid[]) TO authenticated;

COMMIT;
