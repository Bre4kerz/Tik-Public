-- Pantalla Acceso (2026-12-29): solo el superadmin (rol 'superuser' del CMDB,
-- igual que en DS) ve a los miembros de las dos áreas, los autoriza y elige su
-- equipo y rol. La tabla sigue limitada por área para todo lo demás
-- (responsables, tarjetas de agente, métricas).

CREATE FUNCTION public.support_is_superadmin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.cmdb_user_roles cmdb_role
    JOIN auth.users user_account ON user_account.id = auth.uid()
    WHERE cmdb_role.role = 'superuser'
      AND (cmdb_role.user_id = user_account.id
        OR (cmdb_role.user_id IS NULL AND lower(cmdb_role.user_email) = lower(user_account.email)))
  );
$$;
REVOKE ALL ON FUNCTION public.support_is_superadmin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_is_superadmin() TO authenticated;

CREATE FUNCTION public.support_list_members()
RETURNS SETOF public.support_members LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF NOT public.support_is_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin administra los accesos' USING ERRCODE = '42501'; END IF;
  RETURN QUERY SELECT * FROM public.support_members ORDER BY area, display_name;
END;
$$;
REVOKE ALL ON FUNCTION public.support_list_members() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_list_members() TO authenticated;

DROP FUNCTION public.support_authorize_member(text, public.support_member_role, text);
CREATE FUNCTION public.support_authorize_member(
  p_email text, p_role public.support_member_role DEFAULT 'agent', p_display_name text DEFAULT '', p_area public.support_area DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
  user_row auth.users;
  member_row public.support_members;
BEGIN
  IF NOT public.support_is_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin administra los accesos' USING ERRCODE = '42501'; END IF;
  SELECT * INTO user_row FROM auth.users WHERE lower(email) = lower(btrim(p_email)) LIMIT 1;
  IF user_row.id IS NULL THEN RAISE EXCEPTION 'No existe una cuenta con ese correo en Supabase Auth' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO public.support_members (user_id, email, display_name, role, is_active, area)
  VALUES (
    user_row.id, lower(user_row.email),
    COALESCE(NULLIF(btrim(p_display_name), ''), NULLIF(user_row.raw_user_meta_data ->> 'full_name', ''), split_part(user_row.email, '@', 1)),
    p_role, true, coalesce(p_area, public.support_my_area())
  )
  ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email, display_name = EXCLUDED.display_name,
    role = EXCLUDED.role, is_active = true, area = EXCLUDED.area, updated_at = now()
  RETURNING * INTO member_row;
  RETURN to_jsonb(member_row);
END;
$function$;
REVOKE ALL ON FUNCTION public.support_authorize_member(text, public.support_member_role, text, public.support_area) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_authorize_member(text, public.support_member_role, text, public.support_area) TO authenticated;

DROP FUNCTION public.support_update_member(uuid, public.support_member_role, boolean, text);
CREATE FUNCTION public.support_update_member(
  p_user_id uuid, p_role public.support_member_role, p_is_active boolean, p_display_name text, p_area public.support_area DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE member_row public.support_members;
BEGIN
  IF NOT public.support_is_superadmin() THEN RAISE EXCEPTION 'Solo el superadmin administra los accesos' USING ERRCODE = '42501'; END IF;
  UPDATE public.support_members SET role = p_role, is_active = p_is_active, area = coalesce(p_area, area),
    display_name = COALESCE(NULLIF(btrim(p_display_name), ''), display_name), updated_at = now()
  WHERE user_id = p_user_id RETURNING * INTO member_row;
  IF member_row.user_id IS NULL THEN RAISE EXCEPTION 'El miembro no existe' USING ERRCODE = 'P0002'; END IF;
  RETURN to_jsonb(member_row);
END;
$function$;
REVOKE ALL ON FUNCTION public.support_update_member(uuid, public.support_member_role, boolean, text, public.support_area) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_update_member(uuid, public.support_member_role, boolean, text, public.support_area) TO authenticated;
