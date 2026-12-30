/*
  Administrar contactos de clientes desde Tik (2026-11-10)
*/

BEGIN;

CREATE OR REPLACE FUNCTION public.support_save_contact(
  p_contact_id uuid,
  p_client_id uuid,
  p_name text,
  p_email text,
  p_phone text DEFAULT NULL,
  p_is_active boolean DEFAULT true
)
RETURNS public.support_contacts
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  normalized_email text := lower(btrim(coalesce(p_email, '')));
  clean_name text := btrim(coalesce(p_name, ''));
  clean_phone text := NULLIF(btrim(coalesce(p_phone, '')), '');
  current_row public.support_contacts;
  result_row public.support_contacts;
  has_tickets boolean;
BEGIN
  IF NOT public.support_is_supervisor() THEN
    RAISE EXCEPTION 'Se requiere el rol de supervisor' USING ERRCODE = '42501';
  END IF;
  IF length(clean_name) = 0 THEN
    RAISE EXCEPTION 'El nombre es obligatorio' USING ERRCODE = '22023';
  END IF;
  IF normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
    RAISE EXCEPTION 'Ese correo no parece válido' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cmdb_clients WHERE id = p_client_id) THEN
    RAISE EXCEPTION 'El cliente no existe' USING ERRCODE = '23503';
  END IF;
  -- Mismo guard que support_create_ticket: un correo de la empresa solo puede ser
  -- contacto de un cliente interno.
  IF normalized_email LIKE '%@empresa.example' AND NOT public.support_is_internal_client(p_client_id) THEN
    RAISE EXCEPTION 'Un correo @empresa.example no puede ser contacto de un cliente externo' USING ERRCODE = '22023';
  END IF;

  IF p_contact_id IS NOT NULL THEN
    SELECT * INTO current_row FROM public.support_contacts WHERE id = p_contact_id FOR UPDATE;
    IF current_row.id IS NULL THEN
      RAISE EXCEPTION 'El contacto no existe' USING ERRCODE = '23503';
    END IF;
  END IF;

  -- ¿Ya hay otro contacto con ese correo en el cliente destino?
  SELECT * INTO result_row FROM public.support_contacts
  WHERE client_id = p_client_id AND lower(email) = normalized_email
    AND id IS DISTINCT FROM p_contact_id
  LIMIT 1;

  -- Alta nueva
  IF current_row.id IS NULL THEN
    IF result_row.id IS NOT NULL THEN
      RAISE EXCEPTION 'Ese correo ya es contacto de este cliente' USING ERRCODE = '23505';
    END IF;
    INSERT INTO public.support_contacts (client_id, name, email, phone, is_active, created_by_user_id, updated_by_user_id)
    VALUES (p_client_id, clean_name, normalized_email, clean_phone, p_is_active, auth.uid(), auth.uid())
    RETURNING * INTO result_row;
    RETURN result_row;
  END IF;

  -- Mismo cliente: edición simple
  IF current_row.client_id = p_client_id THEN
    IF result_row.id IS NOT NULL THEN
      RAISE EXCEPTION 'Ese correo ya es otro contacto de este cliente' USING ERRCODE = '23505';
    END IF;
    UPDATE public.support_contacts
    SET name = clean_name, email = normalized_email, phone = clean_phone, is_active = p_is_active,
        updated_by_user_id = auth.uid(), updated_at = now()
    WHERE id = current_row.id
    RETURNING * INTO result_row;
    RETURN result_row;
  END IF;

  -- Cambio de cliente
  SELECT EXISTS (SELECT 1 FROM public.support_tickets WHERE requester_contact_id = current_row.id) INTO has_tickets;

  IF NOT has_tickets AND result_row.id IS NULL THEN
    UPDATE public.support_contacts
    SET client_id = p_client_id, name = clean_name, email = normalized_email, phone = clean_phone,
        is_active = p_is_active, updated_by_user_id = auth.uid(), updated_at = now()
    WHERE id = current_row.id
    RETURNING * INTO result_row;
    RETURN result_row;
  END IF;

  -- Con tickets (o el correo ya existe en el destino): desactivar el viejo y
  -- crear/reactivar en el cliente nuevo.
  UPDATE public.support_contacts
  SET is_active = false, updated_by_user_id = auth.uid(), updated_at = now()
  WHERE id = current_row.id;

  IF result_row.id IS NOT NULL THEN
    UPDATE public.support_contacts
    SET name = clean_name, phone = coalesce(clean_phone, phone), is_active = p_is_active,
        updated_by_user_id = auth.uid(), updated_at = now()
    WHERE id = result_row.id
    RETURNING * INTO result_row;
  ELSE
    INSERT INTO public.support_contacts (client_id, name, email, phone, is_active, created_by_user_id, updated_by_user_id)
    VALUES (p_client_id, clean_name, normalized_email, clean_phone, p_is_active, auth.uid(), auth.uid())
    RETURNING * INTO result_row;
  END IF;
  RETURN result_row;
END;
$$;

-- Eliminar: solo si no es solicitante de ningún ticket ni remitente de ningún
-- correo registrado (support_message_shape_check exige sender_contact_id en
-- los mensajes inbound). En esos casos, la opción es desactivarlo.
CREATE OR REPLACE FUNCTION public.support_delete_contact(p_contact_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT public.support_is_supervisor() THEN
    RAISE EXCEPTION 'Se requiere el rol de supervisor' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.support_tickets WHERE requester_contact_id = p_contact_id) THEN
    RAISE EXCEPTION 'Este contacto tiene tickets; desactívalo en lugar de eliminarlo' USING ERRCODE = '23503';
  END IF;
  IF EXISTS (SELECT 1 FROM public.support_messages WHERE sender_contact_id = p_contact_id) THEN
    RAISE EXCEPTION 'Este contacto tiene correos registrados en tickets; desactívalo en lugar de eliminarlo' USING ERRCODE = '23503';
  END IF;
  DELETE FROM public.support_contacts WHERE id = p_contact_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'El contacto no existe' USING ERRCODE = '23503';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.support_delete_contact(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_delete_contact(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.support_save_contact(uuid, uuid, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_save_contact(uuid, uuid, text, text, text, boolean) TO authenticated;

COMMIT;
