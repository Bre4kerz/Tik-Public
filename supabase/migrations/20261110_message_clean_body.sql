/*
  Cuerpo limpio de los correos (2026-11-10)
*/

BEGIN;
ALTER TABLE public.support_messages ADD COLUMN IF NOT EXISTS clean_body text;
COMMENT ON COLUMN public.support_messages.clean_body IS 'Texto del correo sin firma, avisos ni hilo citado (outlook-sync). NULL = usar body.';
COMMIT;
