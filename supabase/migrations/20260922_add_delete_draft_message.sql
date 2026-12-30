/*
  Permite eliminar un borrador de respuesta (outbound / delivery_status = 'draft')
  desde la UI de Tik, antes de que se confirme como enviado.
*/

BEGIN;

CREATE OR REPLACE FUNCTION public.support_delete_draft_message(p_message_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  message_row public.support_messages;
  removed_attachments jsonb;
BEGIN
  IF NOT public.support_is_member() THEN RAISE EXCEPTION 'Se requiere acceso a soporte' USING ERRCODE = '42501'; END IF;

  SELECT * INTO message_row FROM public.support_messages WHERE id = p_message_id;
  IF message_row.id IS NULL
    OR message_row.direction <> 'outbound'
    OR message_row.delivery_status <> 'draft'
    OR (message_row.sender_user_id <> auth.uid() AND NOT public.support_is_supervisor())
  THEN
    RAISE EXCEPTION 'El borrador no existe, ya fue confirmado como enviado, o no tienes permiso para eliminarlo' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('storage_bucket', attachment.storage_bucket, 'storage_path', attachment.storage_path)), '[]'::jsonb)
    INTO removed_attachments
    FROM public.support_attachments attachment
    WHERE attachment.message_id = p_message_id;

  DELETE FROM public.support_messages WHERE id = p_message_id;

  RETURN jsonb_build_object('ticket_id', message_row.ticket_id, 'removed_attachments', removed_attachments);
END;
$$;

REVOKE ALL ON FUNCTION public.support_delete_draft_message(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_delete_draft_message(uuid) TO authenticated;

COMMIT;
