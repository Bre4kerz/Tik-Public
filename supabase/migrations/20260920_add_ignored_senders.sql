/*
  Configuración: dominios/remitentes ignorados
*/

BEGIN;

CREATE TYPE public.support_ignore_match_type AS ENUM ('sender', 'domain');

CREATE TABLE public.support_ignored_senders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_type public.support_ignore_match_type NOT NULL,
  pattern text NOT NULL CHECK (pattern = lower(btrim(pattern)) AND length(pattern) > 0),
  reason text,
  created_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX support_ignored_senders_pattern_key ON public.support_ignored_senders (match_type, pattern);

ALTER TABLE public.support_ignored_senders ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.support_ignored_senders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.support_ignored_senders TO authenticated;

CREATE POLICY "Support members read ignored senders" ON public.support_ignored_senders
  FOR SELECT TO authenticated USING (public.support_is_member());

-- Sin INSERT/UPDATE/DELETE para authenticated -- solo a través de las
-- funciones de abajo, que exigen supervisor. outlook-sync (service_role) lee
-- la tabla sin necesidad de GRANT explícito -- service_role ya tiene acceso
-- implícito en todo este esquema (mismo patrón que support_mailboxes).

CREATE OR REPLACE FUNCTION public.support_add_ignored_sender(
  p_match_type public.support_ignore_match_type,
  p_pattern text,
  p_reason text DEFAULT NULL
)
RETURNS public.support_ignored_senders
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  normalized text := lower(btrim(p_pattern));
  rule_row public.support_ignored_senders;
BEGIN
  IF NOT public.support_is_supervisor() THEN
    RAISE EXCEPTION 'Se requiere el rol de supervisor' USING ERRCODE = '42501';
  END IF;

  -- Si capturan un correo completo ("alguien@dominio.com") para una regla de
  -- dominio, se queda solo con la parte del dominio -- error de captura común.
  IF p_match_type = 'domain' AND position('@' in normalized) > 0 THEN
    normalized := split_part(normalized, '@', 2);
  END IF;
  normalized := ltrim(normalized, '@');

  IF length(normalized) = 0 THEN
    RAISE EXCEPTION 'Captura un correo o dominio válido' USING ERRCODE = '22023';
  END IF;
  IF p_match_type = 'sender' AND normalized !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
    RAISE EXCEPTION 'Ese correo no parece válido' USING ERRCODE = '22023';
  END IF;
  IF p_match_type = 'domain' AND normalized !~ '^[^[:space:]@]+\.[^[:space:]@]+$' THEN
    RAISE EXCEPTION 'Ese dominio no parece válido' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.support_ignored_senders (match_type, pattern, reason, created_by_user_id)
  VALUES (p_match_type, normalized, NULLIF(btrim(p_reason), ''), auth.uid())
  ON CONFLICT (match_type, pattern) DO UPDATE SET reason = EXCLUDED.reason
  RETURNING * INTO rule_row;

  RETURN rule_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.support_remove_ignored_sender(p_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT public.support_is_supervisor() THEN
    RAISE EXCEPTION 'Se requiere el rol de supervisor' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.support_ignored_senders WHERE id = p_id;
END;
$$;

REVOKE ALL ON FUNCTION public.support_add_ignored_sender(public.support_ignore_match_type, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_add_ignored_sender(public.support_ignore_match_type, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.support_remove_ignored_sender(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_remove_ignored_sender(uuid) TO authenticated;

COMMIT;
