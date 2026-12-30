/*
  Ingesta de correo desde Outlook/Graph para Tik
*/

BEGIN;

CREATE TYPE public.support_mailbox_status AS ENUM ('active', 'paused', 'error');
CREATE TYPE public.support_email_intake_status AS ENUM ('queued', 'processing', 'imported', 'needs_triage', 'ignored', 'failed');
CREATE TYPE public.support_email_category AS ENUM ('incidente', 'consulta_general', 'comercial', 'otro');

CREATE TABLE public.support_mailboxes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  graph_user_id text,
  status public.support_mailbox_status NOT NULL DEFAULT 'active',
  delta_link text,
  subscription_id text,
  subscription_expires_at timestamptz,
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT support_mailboxes_email_check CHECK (length(btrim(email)) > 3)
);

CREATE UNIQUE INDEX support_mailboxes_email_key ON public.support_mailboxes (lower(email));

CREATE TABLE public.support_email_intake (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mailbox_id uuid NOT NULL REFERENCES public.support_mailboxes(id) ON DELETE CASCADE,
  provider_message_id text NOT NULL,
  internet_message_id text,
  conversation_id text,
  in_reply_to text,
  references_header text,
  status public.support_email_intake_status NOT NULL DEFAULT 'queued',
  ticket_id uuid REFERENCES public.support_tickets(id) ON DELETE SET NULL,
  classification_category public.support_email_category,
  classification_confidence numeric(4,3) CHECK (classification_confidence IS NULL OR (classification_confidence BETWEEN 0 AND 1)),
  classification_reasoning text,
  failure_reason text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- La restricción de deduplicación mínima según el doc: mailbox + id del proveedor.
CREATE UNIQUE INDEX support_email_intake_dedupe_key
  ON public.support_email_intake (mailbox_id, provider_message_id);
-- Protección secundaria por internetMessageId (puede repetirse entre proveedores distintos, por eso no es UNIQUE global).
CREATE INDEX support_email_intake_internet_message_id_idx
  ON public.support_email_intake (internet_message_id) WHERE internet_message_id IS NOT NULL;
CREATE INDEX support_email_intake_status_idx ON public.support_email_intake (status, received_at);
CREATE INDEX support_email_intake_conversation_idx ON public.support_email_intake (conversation_id) WHERE conversation_id IS NOT NULL;

-- Metadatos de correo en los mensajes existentes, para relacionar hilos de Outlook.
ALTER TABLE public.support_messages
  ADD COLUMN mailbox_id uuid REFERENCES public.support_mailboxes(id) ON DELETE SET NULL,
  ADD COLUMN internet_message_id text,
  ADD COLUMN conversation_id text,
  ADD COLUMN in_reply_to text,
  ADD COLUMN references_header text;

CREATE INDEX support_messages_conversation_idx ON public.support_messages (conversation_id) WHERE conversation_id IS NOT NULL;

ALTER TABLE public.support_mailboxes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_email_intake ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.support_mailboxes, public.support_email_intake FROM anon, authenticated;

-- Solo lectura para el equipo de soporte (para la futura bandeja de triage).
-- La escritura (crear/actualizar filas de intake, mover el cursor del buzón) la hace
-- exclusivamente el worker con la service_role key, que no pasa por RLS -- por eso
-- no hay políticas de INSERT/UPDATE para 'authenticated' en estas dos tablas.
GRANT SELECT ON public.support_mailboxes, public.support_email_intake TO authenticated;

CREATE POLICY "Support members read mailboxes" ON public.support_mailboxes FOR SELECT TO authenticated USING (public.support_is_member());
CREATE POLICY "Support members read email intake" ON public.support_email_intake FOR SELECT TO authenticated USING (public.support_is_member());

COMMIT;
