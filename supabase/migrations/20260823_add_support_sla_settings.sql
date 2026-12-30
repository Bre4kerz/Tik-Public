/*
  Shared visual SLA thresholds for active ticket widgets.
*/

BEGIN;

CREATE TABLE public.support_sla_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  fresh_until_minutes integer NOT NULL DEFAULT 30 CHECK (fresh_until_minutes > 0),
  warning_from_minutes integer NOT NULL DEFAULT 120 CHECK (warning_from_minutes > 0),
  danger_from_minutes integer NOT NULL DEFAULT 300 CHECK (danger_from_minutes > 0),
  critical_from_minutes integer NOT NULL DEFAULT 1440 CHECK (critical_from_minutes > 0),
  fresh_color text NOT NULL DEFAULT '#23d3a2' CHECK (fresh_color ~ '^#[0-9A-Fa-f]{6}$'),
  warning_color text NOT NULL DEFAULT '#f6ba50' CHECK (warning_color ~ '^#[0-9A-Fa-f]{6}$'),
  danger_color text NOT NULL DEFAULT '#ff6f79' CHECK (danger_color ~ '^#[0-9A-Fa-f]{6}$'),
  critical_color text NOT NULL DEFAULT '#ff4050' CHECK (critical_color ~ '^#[0-9A-Fa-f]{6}$'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT support_sla_settings_threshold_order CHECK (
    fresh_until_minutes < warning_from_minutes
    AND warning_from_minutes < danger_from_minutes
    AND danger_from_minutes < critical_from_minutes
  )
);

INSERT INTO public.support_sla_settings (id) VALUES (true);

CREATE OR REPLACE FUNCTION public.support_update_sla_settings(
  p_fresh_until_minutes integer,
  p_warning_from_minutes integer,
  p_danger_from_minutes integer,
  p_critical_from_minutes integer,
  p_fresh_color text,
  p_warning_color text,
  p_danger_color text,
  p_critical_color text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE settings_row public.support_sla_settings;
BEGIN
  IF NOT public.support_is_supervisor() THEN
    RAISE EXCEPTION 'Se requiere el rol de supervisor' USING ERRCODE = '42501';
  END IF;
  IF p_fresh_until_minutes < 1
    OR p_fresh_until_minutes >= p_warning_from_minutes
    OR p_warning_from_minutes >= p_danger_from_minutes
    OR p_danger_from_minutes >= p_critical_from_minutes THEN
    RAISE EXCEPTION 'Los umbrales de tiempo no son válidos' USING ERRCODE = '22023';
  END IF;
  IF p_fresh_color !~ '^#[0-9A-Fa-f]{6}$'
    OR p_warning_color !~ '^#[0-9A-Fa-f]{6}$'
    OR p_danger_color !~ '^#[0-9A-Fa-f]{6}$'
    OR p_critical_color !~ '^#[0-9A-Fa-f]{6}$' THEN
    RAISE EXCEPTION 'Los colores deben usar el formato hexadecimal #RRGGBB' USING ERRCODE = '22023';
  END IF;

  UPDATE public.support_sla_settings SET
    fresh_until_minutes = p_fresh_until_minutes,
    warning_from_minutes = p_warning_from_minutes,
    danger_from_minutes = p_danger_from_minutes,
    critical_from_minutes = p_critical_from_minutes,
    fresh_color = lower(p_fresh_color),
    warning_color = lower(p_warning_color),
    danger_color = lower(p_danger_color),
    critical_color = lower(p_critical_color),
    updated_at = now(),
    updated_by_user_id = auth.uid()
  WHERE id = true
  RETURNING * INTO settings_row;

  RETURN to_jsonb(settings_row) - 'id' - 'updated_at' - 'updated_by_user_id';
END;
$$;

REVOKE ALL ON public.support_sla_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.support_sla_settings TO authenticated;

ALTER TABLE public.support_sla_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Support members read SLA settings"
ON public.support_sla_settings FOR SELECT TO authenticated
USING (public.support_is_member());

REVOKE ALL ON FUNCTION public.support_update_sla_settings(integer, integer, integer, integer, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_update_sla_settings(integer, integer, integer, integer, text, text, text, text) TO authenticated;

COMMIT;
