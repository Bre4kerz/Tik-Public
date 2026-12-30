-- Prueba del rol pantalla (viewer). Crea usuarios y cambios temporales: correr SIEMPRE
-- dentro de BEGIN ... ROLLBACK, despues de 20261109_support_viewer_role.sql.
-- Cualquier ASSERT que falle aborta la transaccion y no queda nada en la base.

SELECT set_config('test.viewer_id', gen_random_uuid()::text, true);
SELECT set_config('test.agent_id', gen_random_uuid()::text, true);
SELECT set_config('test.supervisor_id', (SELECT user_id::text FROM public.support_members WHERE role = 'supervisor' AND is_active LIMIT 1), true);
SELECT set_config('test.ticket_id', (SELECT id::text FROM public.support_tickets ORDER BY created_at DESC LIMIT 1), true);

INSERT INTO auth.users (id, email, aud, role)
VALUES
  (current_setting('test.viewer_id')::uuid, 'prueba-pantalla@example.invalid', 'authenticated', 'authenticated'),
  (current_setting('test.agent_id')::uuid, 'prueba-agente@example.invalid', 'authenticated', 'authenticated');
INSERT INTO public.support_members (user_id, email, display_name, role, is_active)
VALUES
  (current_setting('test.viewer_id')::uuid, 'prueba-pantalla@example.invalid', 'Prueba pantalla', 'viewer', true),
  (current_setting('test.agent_id')::uuid, 'prueba-agente@example.invalid', 'Prueba agente', 'agent', true);

-- 1) Como la cuenta de pantalla
SELECT set_config('request.jwt.claims', json_build_object('sub', current_setting('test.viewer_id'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  affected integer;
BEGIN
  ASSERT public.support_can_read(), 'la pantalla debe poder leer';
  ASSERT NOT public.support_is_member(), 'la pantalla no debe contar como quien atiende tickets';
  ASSERT (SELECT count(*) FROM public.support_tickets) > 0, 'la pantalla debe ver tickets';
  ASSERT (SELECT count(*) FROM public.cmdb_clients) > 0, 'la pantalla debe ver clientes';
  ASSERT (SELECT count(*) FROM public.support_contacts) > 0, 'la pantalla debe ver contactos';
  ASSERT (SELECT count(*) FROM public.support_members) > 0, 'la pantalla debe ver al equipo';
  ASSERT (SELECT count(*) FROM public.support_sla_settings) > 0, 'la pantalla debe ver los colores por tiempo';
  ASSERT (SELECT count(*) FROM public.support_messages) = 0, 'la pantalla NO debe leer mensajes';
  ASSERT (SELECT count(*) FROM public.support_attachments) = 0, 'la pantalla NO debe leer adjuntos';
  ASSERT (SELECT count(*) FROM public.support_email_intake) = 0, 'la pantalla NO debe leer correos';
  ASSERT (SELECT count(*) FROM public.support_mailboxes) = 0, 'la pantalla NO debe leer buzones';
  ASSERT public.support_needs_triage_count() >= 0, 'la pantalla debe poder contar correos por clasificar';
  PERFORM * FROM public.support_recent_activity(5);

  UPDATE public.support_tickets SET priority = priority WHERE id = current_setting('test.ticket_id')::uuid;
  GET DIAGNOSTICS affected = ROW_COUNT;
  ASSERT affected = 0, 'la pantalla NO debe poder editar tickets';

  BEGIN
    PERFORM public.support_create_ticket(
      (SELECT id FROM public.cmdb_clients LIMIT 1), 'Prueba', 'prueba@example.invalid', NULL, 'Prueba pantalla', 'No debe crearse');
    RAISE EXCEPTION 'FALLO: la pantalla pudo crear un ticket';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM public.support_bulk_set_status(ARRAY[current_setting('test.ticket_id')::uuid], 'closed', 'Prueba de la pantalla');
    RAISE EXCEPTION 'FALLO: la pantalla pudo cerrar tickets';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

-- 2) Un supervisor real sigue igual que antes
RESET ROLE;
SELECT set_config('request.jwt.claims', json_build_object('sub', current_setting('test.supervisor_id'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  ASSERT public.support_is_member(), 'un supervisor debe seguir contando como miembro';
  ASSERT public.support_can_read(), 'un supervisor debe poder leer';
  ASSERT (SELECT count(*) FROM public.support_messages) > 0, 'un supervisor debe seguir leyendo mensajes';
END $$;

-- 3) Reglas de asignacion (como el sistema, sin usuario)
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);
DO $$
BEGIN
  BEGIN
    UPDATE public.support_tickets SET assignee_user_id = current_setting('test.viewer_id')::uuid
    WHERE id = current_setting('test.ticket_id')::uuid;
    RAISE EXCEPTION 'FALLO: se asigno un ticket a la pantalla';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  UPDATE public.support_tickets SET assignee_user_id = current_setting('test.agent_id')::uuid, status = 'open'
  WHERE id = current_setting('test.ticket_id')::uuid;
  BEGIN
    UPDATE public.support_members SET role = 'viewer' WHERE user_id = current_setting('test.agent_id')::uuid;
    RAISE EXCEPTION 'FALLO: se convirtio en pantalla a alguien con tickets activos';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

SELECT 'prueba del rol pantalla: OK' AS resultado;
