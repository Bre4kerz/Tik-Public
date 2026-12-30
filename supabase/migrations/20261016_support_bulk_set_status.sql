/*
  Cierre y resolución masiva solo para supervisores
*/

BEGIN;

CREATE OR REPLACE FUNCTION public.support_bulk_set_status(p_ticket_ids uuid[], p_status text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  changed integer;
  new_status public.support_ticket_status;
BEGIN
  IF NOT public.support_is_supervisor() THEN
    RAISE EXCEPTION 'Solo un supervisor puede cerrar o resolver tickets en masa' USING ERRCODE = '42501';
  END IF;
  IF p_status NOT IN ('resolved', 'closed') THEN
    RAISE EXCEPTION 'Estado no permitido para la acción masiva: %', p_status USING ERRCODE = '22023';
  END IF;
  IF p_ticket_ids IS NULL OR cardinality(p_ticket_ids) = 0 THEN
    RETURN 0;
  END IF;
  -- Tope por llamada: cada ticket dispara sus triggers y bloquea su fila.
  IF cardinality(p_ticket_ids) > 500 THEN
    RAISE EXCEPTION 'Se pueden cambiar hasta 500 tickets por vez' USING ERRCODE = '22023';
  END IF;

  -- status es el enum support_ticket_status: texto -> enum solo con cast explícito
  -- (mismo caso que 20260914_fix_intake_status_cast).
  new_status := p_status::public.support_ticket_status;

  UPDATE public.support_tickets
  SET status = new_status
  WHERE id = ANY(p_ticket_ids) AND status <> new_status;
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END;
$$;

REVOKE ALL ON FUNCTION public.support_bulk_set_status(uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_bulk_set_status(uuid[], text) TO authenticated;

COMMIT;
