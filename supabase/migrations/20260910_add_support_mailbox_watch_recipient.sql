/*
  Filtro de destinatario vigilado para buzones de prueba
*/

BEGIN;

ALTER TABLE public.support_mailboxes
  ADD COLUMN watch_recipient text;

COMMENT ON COLUMN public.support_mailboxes.watch_recipient IS
  'Si no es NULL, outlook-sync ignora mensajes que no traigan esta dirección en To/Cc. Pensado para probar con un buzón personal que recibe copias vía lista de distribución.';

COMMIT;
