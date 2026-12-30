# Tickets desde el correo

La Edge Function `outlook-sync` lee el buzón de soporte con Microsoft Graph y crea
o actualiza tickets.

## Qué hace

1. Lee los mensajes recientes de cada fila activa de `support_mailboxes`.
2. Descarta los ya procesados y los remitentes ignorados.
3. Busca el ticket por hilo, por folio `[TIK-000123]` o por asunto.
4. Si es un hilo nuevo, Claude decide si es una solicitud de soporte, su prioridad
   y su nivel (1 → Helpdesk; 2 y 3 → Servers).
5. El cliente sale solo de una coincidencia exacta con un contacto activo. Si no la
   hay, el correo queda en triage: nunca se adivina.

## Configuración

1. En Entra ID registra una aplicación con permiso de aplicación `Mail.Read` y
   limítala con RBAC de Exchange Online al buzón de soporte.
2. Guarda los secretos de la función:

```bash
supabase secrets set MS_GRAPH_TENANT_ID=... MS_GRAPH_CLIENT_ID=... MS_GRAPH_CLIENT_SECRET=... ANTHROPIC_API_KEY=...
```

3. Despliega `outlook-sync` y `outlook-create-reply`.
4. Agrega el buzón en `support_mailboxes`. `watch_recipient` permite probar con un
   buzón personal filtrando por destinatario; en producción déjalo en NULL.
5. Programa `outlook-sync` cada 5 minutos con `pg_cron` y `pg_net`, con la llave
   en Supabase Vault.
