-- Rol "pantalla" (viewer): cuenta de solo lectura para la TV del modo pantalla.
-- Requiere 20261109_support_viewer_role_enum.sql.
--
-- support_is_member() pasa a significar "puede trabajar tickets" (agente o supervisor).
-- Todas las funciones y politicas de escritura ya lo usan, asi que el viewer queda fuera
-- de ellas sin reescribirlas. Las pocas lecturas que necesita el modo pantalla usan
-- support_can_read(): tickets, clientes, contactos, equipo, colores por tiempo, la
-- actividad reciente y el conteo de correos por clasificar. Mensajes, adjuntos, correos
-- y buzones siguen solo para agentes y supervisores.

CREATE OR REPLACE FUNCTION public.support_can_read()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.support_members member
    WHERE member.user_id = auth.uid() AND member.is_active
  );
$function$;

CREATE OR REPLACE FUNCTION public.support_is_member()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.support_members member
    WHERE member.user_id = auth.uid()
      AND member.is_active
      AND member.role <> 'viewer'
  );
$function$;

ALTER POLICY "Support members read tickets" ON public.support_tickets USING (public.support_can_read());
ALTER POLICY "Support members read clients" ON public.cmdb_clients USING (public.support_can_read());
ALTER POLICY "Support members read contacts" ON public.support_contacts USING (public.support_can_read());
ALTER POLICY "Support members read members" ON public.support_members USING (public.support_can_read());
ALTER POLICY "Support members read SLA settings" ON public.support_sla_settings USING (public.support_can_read());

-- Igual que antes, solo cambia el permiso: la pantalla muestra esta actividad.
CREATE OR REPLACE FUNCTION public.support_recent_activity(p_limit integer DEFAULT 30)
 RETURNS TABLE(id bigint, kind text, ticket_id uuid, ticket_number bigint, subject text, client_name text, actor_name text, resolution_note text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NOT public.support_can_read() THEN
    RAISE EXCEPTION 'Solo miembros de soporte' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    event.id,
    CASE WHEN event.event_type = 'ticket.created' THEN 'created' ELSE event.changes -> 'status' ->> 'to' END,
    ticket.id,
    ticket.ticket_number,
    ticket.subject,
    client.name,
    NULLIF(coalesce(NULLIF(member.display_name, ''), member.email), ''),
    event.changes -> 'resolution_note' ->> 'to',
    event.created_at
  FROM public.support_ticket_events event
  JOIN public.support_tickets ticket ON ticket.id = event.ticket_id
  LEFT JOIN public.cmdb_clients client ON client.id = ticket.client_id
  LEFT JOIN public.support_members member ON member.user_id = event.actor_user_id
  WHERE event.event_type = 'ticket.created'
     OR (
       event.changes -> 'status' ->> 'to' IN ('resolved', 'closed')
       AND coalesce(event.changes -> 'status' ->> 'from', '') NOT IN ('resolved', 'closed')
     )
  ORDER BY event.created_at DESC, event.id DESC
  LIMIT least(greatest(coalesce(p_limit, 30), 1), 100);
END;
$function$;

-- Solo el numero: la pantalla no necesita leer el contenido de los correos.
CREATE OR REPLACE FUNCTION public.support_needs_triage_count()
RETURNS integer
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF NOT public.support_can_read() THEN
    RAISE EXCEPTION 'Solo miembros de soporte' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT count(*)::integer FROM public.support_email_intake WHERE status = 'needs_triage');
END;
$function$;

REVOKE ALL ON FUNCTION public.support_can_read() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.support_needs_triage_count() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_can_read() TO authenticated;
GRANT EXECUTE ON FUNCTION public.support_needs_triage_count() TO authenticated;

-- Una cuenta de pantalla nunca es responsable de tickets.
CREATE OR REPLACE FUNCTION public.support_ticket_assignee_not_viewer()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  IF NEW.assignee_user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.support_members member
    WHERE member.user_id = NEW.assignee_user_id AND member.role = 'viewer'
  ) THEN
    RAISE EXCEPTION 'Una cuenta de pantalla no puede ser responsable de tickets' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS support_ticket_assignee_not_viewer ON public.support_tickets;
CREATE TRIGGER support_ticket_assignee_not_viewer
  BEFORE INSERT OR UPDATE OF assignee_user_id ON public.support_tickets
  FOR EACH ROW EXECUTE FUNCTION public.support_ticket_assignee_not_viewer();

-- Y no se convierte en pantalla a alguien que todavia tiene tickets activos asignados.
CREATE OR REPLACE FUNCTION public.support_member_viewer_without_tickets()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  IF NEW.role = 'viewer' AND OLD.role IS DISTINCT FROM NEW.role AND EXISTS (
    SELECT 1 FROM public.support_tickets ticket
    WHERE ticket.assignee_user_id = NEW.user_id
      AND ticket.status IN ('open', 'in_progress', 'waiting_customer', 'scheduled')
  ) THEN
    RAISE EXCEPTION 'Reasigna sus tickets activos antes de convertirlo en cuenta de pantalla' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS support_member_viewer_without_tickets ON public.support_members;
CREATE TRIGGER support_member_viewer_without_tickets
  BEFORE UPDATE OF role ON public.support_members
  FOR EACH ROW EXECUTE FUNCTION public.support_member_viewer_without_tickets();
