/*
  Agrega el valor 'scheduled' ("Agendado") a support_ticket_status.
*/

BEGIN;

ALTER TYPE public.support_ticket_status ADD VALUE 'scheduled';

COMMIT;
