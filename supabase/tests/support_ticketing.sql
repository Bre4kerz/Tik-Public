DO $$
BEGIN
  ASSERT to_regclass('public.support_members') IS NOT NULL, 'support_members missing';
  ASSERT to_regclass('public.support_contacts') IS NOT NULL, 'support_contacts missing';
  ASSERT to_regclass('public.support_tickets') IS NOT NULL, 'support_tickets missing';
  ASSERT to_regclass('public.support_messages') IS NOT NULL, 'support_messages missing';
  ASSERT to_regclass('public.support_attachments') IS NOT NULL, 'support_attachments missing';
  ASSERT to_regclass('public.support_ticket_events') IS NOT NULL, 'support_ticket_events missing';
  ASSERT to_regprocedure('public.support_is_member()') IS NOT NULL, 'support_is_member missing';
  ASSERT to_regprocedure('public.support_is_supervisor()') IS NOT NULL, 'support_is_supervisor missing';
  ASSERT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'support-attachments' AND NOT public), 'private attachment bucket missing';
  ASSERT NOT has_table_privilege('anon', 'public.support_tickets', 'SELECT'), 'anon must not read tickets';
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.support_tickets'::regclass), 'tickets RLS disabled';

  -- Ingesta de correo (Fase 1 de docs/correo.md)
  ASSERT to_regclass('public.support_mailboxes') IS NOT NULL, 'support_mailboxes missing';
  ASSERT to_regclass('public.support_email_intake') IS NOT NULL, 'support_email_intake missing';
  ASSERT NOT has_table_privilege('anon', 'public.support_mailboxes', 'SELECT'), 'anon must not read mailboxes';
  ASSERT NOT has_table_privilege('anon', 'public.support_email_intake', 'SELECT'), 'anon must not read email intake';
  ASSERT NOT has_table_privilege('authenticated', 'public.support_email_intake', 'INSERT'), 'authenticated must not write intake directly (worker uses service_role)';
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.support_email_intake'::regclass), 'email intake RLS disabled';
  ASSERT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'support_messages' AND column_name = 'conversation_id'
  ), 'support_messages missing conversation_id';
  ASSERT to_regprocedure(
    'public.support_ingest_email_message(text, text, text, text, uuid, text, text, text, text, text, timestamptz, public.support_ticket_priority, boolean, text)'
  ) IS NOT NULL, 'support_ingest_email_message missing';
  ASSERT NOT has_function_privilege(
    'authenticated',
    'public.support_ingest_email_message(text, text, text, text, uuid, text, text, text, text, text, timestamptz, public.support_ticket_priority, boolean, text)',
    'EXECUTE'
  ), 'authenticated must not call the ingestion worker function';

  ASSERT to_regprocedure(
    'public.support_resolve_email_intake(uuid, uuid, public.support_ticket_priority, uuid, text, text)'
  ) IS NOT NULL, 'support_resolve_email_intake missing';
  ASSERT has_function_privilege(
    'authenticated',
    'public.support_resolve_email_intake(uuid, uuid, public.support_ticket_priority, uuid, text, text)',
    'EXECUTE'
  ), 'authenticated must be able to resolve triage into a ticket';
  ASSERT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'support_email_intake' AND column_name = 'sender_email'
  ), 'support_email_intake missing sender_email';

  -- Reasignar contacto de ticket + color por tiempo atado al último cambio de estado
  ASSERT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'support_tickets' AND column_name = 'status_changed_at'
  ), 'support_tickets missing status_changed_at';
  ASSERT to_regprocedure(
    'public.support_reassign_ticket_contact(uuid, uuid, text, text, text)'
  ) IS NOT NULL, 'support_reassign_ticket_contact missing';
  ASSERT has_function_privilege(
    'authenticated',
    'public.support_reassign_ticket_contact(uuid, uuid, text, text, text)',
    'EXECUTE'
  ), 'authenticated must be able to reassign a ticket contact';

  -- Descartar un correo de triage sin crear ticket
  ASSERT to_regprocedure(
    'public.support_dismiss_email_intake(uuid)'
  ) IS NOT NULL, 'support_dismiss_email_intake missing';
  ASSERT has_function_privilege(
    'authenticated',
    'public.support_dismiss_email_intake(uuid)',
    'EXECUTE'
  ), 'authenticated must be able to dismiss a triage email';

  -- Configuración: dominios/remitentes ignorados (página de Configuración)
  ASSERT to_regclass('public.support_ignored_senders') IS NOT NULL, 'support_ignored_senders missing';
  ASSERT NOT has_table_privilege('anon', 'public.support_ignored_senders', 'SELECT'), 'anon must not read ignored senders';
  ASSERT NOT has_table_privilege('authenticated', 'public.support_ignored_senders', 'INSERT'), 'authenticated must not insert ignore rules directly (only via support_add_ignored_sender)';
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.support_ignored_senders'::regclass), 'ignored senders RLS disabled';
  ASSERT to_regprocedure(
    'public.support_add_ignored_sender(public.support_ignore_match_type, text, text)'
  ) IS NOT NULL, 'support_add_ignored_sender missing';
  ASSERT to_regprocedure(
    'public.support_remove_ignored_sender(uuid)'
  ) IS NOT NULL, 'support_remove_ignored_sender missing';
  ASSERT has_function_privilege(
    'authenticated',
    'public.support_add_ignored_sender(public.support_ignore_match_type, text, text)',
    'EXECUTE'
  ), 'authenticated must be able to call support_add_ignored_sender (enforcement of supervisor-only is inside the function)';

  -- Colores por tiempo activo (SLA visual) -- faltaba en este archivo; se
  -- descubrió que 20260823_add_support_sla_settings.sql nunca se había
  -- corrido en este proyecto porque fetchTicketAgeSettings cae en un
  -- fallback silencioso a valores por defecto cuando falta la tabla, así que
  -- nadie lo notó hasta intentar guardar cambios.
  ASSERT to_regclass('public.support_sla_settings') IS NOT NULL, 'support_sla_settings missing';
  ASSERT to_regprocedure(
    'public.support_update_sla_settings(integer, integer, integer, integer, text, text, text, text)'
  ) IS NOT NULL, 'support_update_sla_settings missing';
  ASSERT has_function_privilege(
    'authenticated',
    'public.support_update_sla_settings(integer, integer, integer, integer, text, text, text, text)',
    'EXECUTE'
  ), 'authenticated must be able to call support_update_sla_settings (enforcement of supervisor-only is inside the function)';

  -- Eliminar un borrador de respuesta (outbound, delivery_status = draft) antes de confirmarlo
  ASSERT to_regprocedure(
    'public.support_delete_draft_message(uuid)'
  ) IS NOT NULL, 'support_delete_draft_message missing';
  ASSERT has_function_privilege(
    'authenticated',
    'public.support_delete_draft_message(uuid)',
    'EXECUTE'
  ), 'authenticated must be able to call support_delete_draft_message (own-draft-or-supervisor check is inside the function)';

  -- Estado 'scheduled' ("Agendado") para actividades programadas a futuro
  -- (p. ej. un apagado de servidores) que no deben contar contra los KPIs
  -- mientras esperan su fecha.
  ASSERT 'scheduled' = ANY (
    ARRAY(SELECT unnest(enum_range(NULL::public.support_ticket_status))::text)
  ), 'support_ticket_status missing scheduled value';
  ASSERT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'support_tickets' AND column_name = 'scheduled_for'
  ), 'support_tickets missing scheduled_for';
  ASSERT to_regprocedure(
    'public.support_escalate_overdue_scheduled_tickets()'
  ) IS NOT NULL, 'support_escalate_overdue_scheduled_tickets missing';
  ASSERT NOT has_function_privilege(
    'authenticated',
    'public.support_escalate_overdue_scheduled_tickets()',
    'EXECUTE'
  ), 'authenticated must not call the escalation worker function directly (only pg_cron does)';

  -- Recomendación corta del LLM para el técnico, generada por la misma
  -- clasificación de Claude que ya corre en outlook-sync.
  ASSERT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'support_tickets' AND column_name = 'ai_recommendation'
  ), 'support_tickets missing ai_recommendation';
  ASSERT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'support_email_intake' AND column_name = 'ai_recommendation'
  ), 'support_email_intake missing ai_recommendation';
  -- Regresión del bug real de 20260926: agregar un parámetro con CREATE OR
  -- REPLACE crea una sobrecarga aparte con EXECUTE abierto a PUBLIC por
  -- default -- ya se revisa authenticated arriba (misma función, firma
  -- actualizada); aquí se agrega anon, que antes no se checaba para esta
  -- función.
  ASSERT NOT has_function_privilege(
    'anon',
    'public.support_ingest_email_message(text, text, text, text, uuid, text, text, text, text, text, timestamptz, public.support_ticket_priority, boolean, text)',
    'EXECUTE'
  ), 'anon must not call the email ingestion worker function';

  -- Clientes internos (20260929): un correo @empresa.example solo puede ser
  -- contacto de un cliente marcado como interno.
  ASSERT to_regclass('public.support_internal_clients') IS NOT NULL, 'support_internal_clients missing';
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.support_internal_clients'::regclass), 'internal clients RLS disabled';
  ASSERT NOT has_table_privilege('anon', 'public.support_internal_clients', 'SELECT'), 'anon must not read internal clients';
  ASSERT NOT has_function_privilege('authenticated', 'public.support_contact_email_blocked(text, uuid)', 'EXECUTE'),
    'support_contact_email_blocked is internal to the SECURITY DEFINER functions';
  -- Independiente de datos: un uuid aleatorio nunca es cliente interno.
  ASSERT public.support_contact_email_blocked('alguien@empresa.example', gen_random_uuid()),
    'an internal email must stay blocked for a non-internal client';
  ASSERT NOT public.support_contact_email_blocked('alguien@cliente-externo.com', gen_random_uuid()),
    'an external email must not be blocked';
END;
$$;
