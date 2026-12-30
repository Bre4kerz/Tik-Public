-- Prueba de support_save_contact. Correr SIEMPRE dentro de BEGIN ... ROLLBACK,
-- despues de 20261110_contacts_admin.sql.
SELECT set_config('test.sup', (SELECT user_id::text FROM public.support_members WHERE role='supervisor' AND is_active LIMIT 1), true);
SELECT set_config('test.agent', coalesce((SELECT user_id::text FROM public.support_members WHERE role='agent' AND is_active LIMIT 1), ''), true);
SELECT set_config('test.c1', (SELECT id::text FROM public.cmdb_clients c WHERE NOT public.support_is_internal_client(c.id) ORDER BY name LIMIT 1), true);
SELECT set_config('test.c2', (SELECT id::text FROM public.cmdb_clients c WHERE NOT public.support_is_internal_client(c.id) ORDER BY name OFFSET 1 LIMIT 1), true);
SELECT set_config('test.withtickets', (SELECT c.id::text FROM public.support_contacts c WHERE c.is_active AND EXISTS (SELECT 1 FROM public.support_tickets t WHERE t.requester_contact_id=c.id) LIMIT 1), true);

SELECT set_config('request.jwt.claims', json_build_object('sub', current_setting('test.sup'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE r public.support_contacts; old public.support_contacts; tickets_before int; dest uuid;
BEGIN
  -- alta
  r := public.support_save_contact(NULL, current_setting('test.c1')::uuid, ' Prueba Uno ', ' Prueba.Uno@Example.com ', NULL, true);
  ASSERT r.email = 'prueba.uno@example.com' AND r.name = 'Prueba Uno', 'alta normaliza';
  -- duplicado en el mismo cliente
  BEGIN
    PERFORM public.support_save_contact(NULL, current_setting('test.c1')::uuid, 'Otro', 'prueba.uno@example.com');
    RAISE EXCEPTION 'FALLO: duplicado permitido';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  -- interno en cliente externo
  BEGIN
    PERFORM public.support_save_contact(NULL, current_setting('test.c1')::uuid, 'Interno', 'alguien@empresa.example');
    RAISE EXCEPTION 'FALLO: interno permitido en externo';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  -- mover sin tickets: mismo id
  old := r;
  r := public.support_save_contact(old.id, current_setting('test.c2')::uuid, 'Prueba Uno', 'prueba.uno@example.com', '123', true);
  ASSERT r.id = old.id AND r.client_id = current_setting('test.c2')::uuid AND r.phone = '123', 'mover sin tickets';
  -- mover con tickets: viejo inactivo, nuevo en destino, tickets intactos
  SELECT * INTO old FROM public.support_contacts WHERE id = current_setting('test.withtickets')::uuid;
  SELECT count(*) INTO tickets_before FROM public.support_tickets WHERE requester_contact_id = old.id AND client_id = old.client_id;
  dest := (SELECT id FROM public.cmdb_clients c WHERE c.id <> old.client_id
           AND (NOT old.email ILIKE '%@empresa.example' OR public.support_is_internal_client(c.id))
           AND NOT EXISTS (SELECT 1 FROM public.support_contacts x WHERE x.client_id=c.id AND lower(x.email)=lower(old.email)) LIMIT 1);
  r := public.support_save_contact(old.id, dest, old.name, old.email, old.phone, true);
  ASSERT r.id <> old.id AND r.client_id = dest AND r.is_active, 'nuevo contacto en destino';
  ASSERT NOT (SELECT is_active FROM public.support_contacts WHERE id = old.id), 'viejo desactivado';
  ASSERT (SELECT count(*) FROM public.support_tickets WHERE requester_contact_id = old.id AND client_id = old.client_id) = tickets_before, 'tickets intactos';
END $$;

-- un agente no puede
RESET ROLE;
SELECT set_config('request.jwt.claims', json_build_object('sub', nullif(current_setting('test.agent'),''), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  IF current_setting('test.agent') = '' THEN RETURN; END IF;
  BEGIN
    PERFORM public.support_save_contact(NULL, current_setting('test.c1')::uuid, 'X', 'x@example.com');
    RAISE EXCEPTION 'FALLO: un agente pudo guardar';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT 'prueba contactos: OK' AS resultado;

-- Eliminar (como supervisor)
RESET ROLE;
SELECT set_config('request.jwt.claims', json_build_object('sub', current_setting('test.sup'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE r public.support_contacts;
BEGIN
  r := public.support_save_contact(NULL, current_setting('test.c1')::uuid, 'Para borrar', 'para.borrar@example.com');
  PERFORM public.support_delete_contact(r.id);
  ASSERT NOT EXISTS (SELECT 1 FROM public.support_contacts WHERE id = r.id), 'debio eliminarse';
  BEGIN
    PERFORM public.support_delete_contact((SELECT requester_contact_id FROM public.support_tickets LIMIT 1));
    RAISE EXCEPTION 'FALLO: se elimino un contacto con tickets';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    PERFORM public.support_delete_contact((SELECT m.sender_contact_id FROM public.support_messages m
      WHERE m.sender_contact_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.support_tickets t WHERE t.requester_contact_id = m.sender_contact_id) LIMIT 1));
    RAISE EXCEPTION 'FALLO: se elimino un contacto con correos';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;
SELECT 'prueba eliminar: OK' AS resultado;
