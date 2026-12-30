/*
  Descartar un correo de triage sin crear ticket
*/

BEGIN;

CREATE OR REPLACE FUNCTION public.support_dismiss_email_intake(p_intake_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT public.support_is_member() THEN RAISE EXCEPTION 'Se requiere acceso a soporte' USING ERRCODE = '42501'; END IF;

  UPDATE public.support_email_intake
  SET status = 'ignored', processed_at = now()
  WHERE id = p_intake_id AND status = 'needs_triage';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Este correo ya no está pendiente de clasificar' USING ERRCODE = '22023';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.support_dismiss_email_intake(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_dismiss_email_intake(uuid) TO authenticated;

COMMIT;
