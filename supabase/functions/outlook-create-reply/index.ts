// supabase/functions/outlook-create-reply/index.ts
//
// Punto 2 de la sesión del 2026-09-11: "Abrir en Outlook" generaba un correo
// nuevo (mailto:) en vez de un Reply All real -- mailto: no puede referenciar
// un mensaje existente ni fijar In-Reply-To/References.
//
// Historial de esta misma sesión (para no repetir vueltas ya dadas):
//   v1: createReplyAll + abrir su `webLink` -> funcionó, pero `webLink`
//       SIEMPRE abre Outlook en el navegador (así lo documenta Graph); no
//       existe un esquema de URI soportado en Windows para mandar un mensaje
//       específico a la app de escritorio (ms-outlook:// está roto en
//       Windows). Se revirtió porque en ese momento se prefería la app de
//       escritorio.
//   v2: se usó createReplyAll SOLO para calcular el To/CC correctos, se
//       borraba el borrador temporal, y el frontend armaba un mailto:
//       enriquecido con ese CC (sí abre la app de escritorio). Funcionó, pero
//       el correo queda separado del hilo original (mailto: no puede fijar
//       encabezados de hilo).
//   v3 (esta versión): el usuario corrigió la prioridad -- dar seguimiento
//       sobre el MISMO hilo es más importante que qué app abre. Se vuelve al
//       enfoque de v1 (borrador real vía Graph, se abre su `webLink` en el
//       navegador), con dos mejoras pedidas explícitamente:
//         - Deduplicación: si ya existe un borrador sin enviar de esta misma
//           conversación (alguien le dio "Abrir en Outlook" antes sin
//           enviarlo), se reutiliza y actualiza en vez de crear uno nuevo --
//           evita acumular borradores de Reply All parecidos en el buzón
//           compartido.
//         - El texto del agente se inserta envuelto en marcadores fijos
//           (<!--tik:start-->/<!--tik:end--> en HTML, [TIK:START]/[TIK:END]
//           en texto plano) precisamente para poder reemplazarlo limpio en
//           una reutilización futura sin duplicar ni perder la cita del
//           mensaje original.
//
// Si el ticket no tiene ningún correo entrante real de Graph que enlazar
// (ticket creado a mano, o de antes de la ingesta automática), regresa
// { graphAvailable: false } y el frontend cae a mailto: -- no rompe nada.
//
// A diferencia de outlook-sync (que solo dispara el cron), a esta función la
// llama directo el navegador del agente vía supabase.functions.invoke(), así
// que necesita CORS y validar el JWT del usuario a mano (no hay RLS de por
// medio una vez que se usa el service role para hablar con Graph).
//
// Secrets requeridos (los mismos que ya usa outlook-sync -- son del proyecto,
// no hace falta configurarlos de nuevo para esta función):
//   MS_GRAPH_TENANT_ID, MS_GRAPH_CLIENT_ID, MS_GRAPH_CLIENT_SECRET
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY los inyecta Supabase automáticamente.
//
// Requiere el permiso de aplicación Mail.ReadWrite en Entra ID (consentimiento
// de admin) -- Mail.Read (el único que había antes de esta función) no
// alcanza para crear, buscar ni editar borradores, solo para leer.

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { replaceBetween } from './draft.ts'

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0'

const HTML_START = '<!--tik:start-->'
const HTML_END = '<!--tik:end-->'
const TEXT_START = 'TIK:START'
const TEXT_END = 'TIK:END'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && 'message' in error && typeof (error as { message: unknown }).message === 'string') {
    return (error as { message: string }).message
  }
  return String(error)
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } })
}

// Copiado de outlook-sync/index.ts a propósito -- cada función se despliega
// pegando sus archivos en el dashboard (sin CLI de Supabase), así que un
// módulo compartido entre funciones complicaría ese flujo sin necesidad.
async function getGraphToken(): Promise<string> {
  const tenantId = Deno.env.get('MS_GRAPH_TENANT_ID')
  const clientId = Deno.env.get('MS_GRAPH_CLIENT_ID')
  const clientSecret = Deno.env.get('MS_GRAPH_CLIENT_SECRET')
  if (!tenantId || !clientId || !clientSecret) {
    throw new Error('Faltan MS_GRAPH_TENANT_ID / MS_GRAPH_CLIENT_ID / MS_GRAPH_CLIENT_SECRET en los secrets del proyecto')
  }

  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: clientId,
    client_secret: clientSecret,
    scope: 'https://graph.microsoft.com/.default',
  })

  const response = await fetch(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })
  if (!response.ok) {
    throw new Error(`No fue posible obtener el token de Graph: ${response.status} ${await response.text()}`)
  }
  const data = await response.json()
  return data.access_token as string
}

type GraphRecipient = { emailAddress?: { address?: string } }
type GraphMessageBody = { contentType?: string; content?: string }
type GraphDraft = {
  id: string
  webLink: string
  body?: GraphMessageBody
  toRecipients?: GraphRecipient[]
  ccRecipients?: GraphRecipient[]
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function wrapAgentText(agentText: string, contentType: 'html' | 'text'): string {
  if (contentType === 'text') return `${TEXT_START}\n${agentText}\n${TEXT_END}`
  const htmlText = escapeHtml(agentText).split('\n').join('<br>')
  return `${HTML_START}${htmlText}${HTML_END}`
}

// Primera vez que se crea un borrador para esta conversación: arma el texto del
// agente (envuelto en marcadores) encima de la cita que Graph ya generó solo.
function buildFreshBody(agentText: string, original: GraphMessageBody): GraphMessageBody {
  const contentType = original.contentType === 'text' ? 'text' : 'html'
  const originalContent = original.content ?? ''
  const wrapped = wrapAgentText(agentText, contentType)
  return { contentType, content: contentType === 'text' ? `${wrapped}\n\n${originalContent}` : `${wrapped}<br>${originalContent}` }
}

// Ya existe un borrador de un intento anterior sin enviar: reemplaza SOLO lo
// que quedó entre los marcadores (el texto viejo del agente), sin tocar la
// cita del mensaje original que va después. Si no encuentra los marcadores
// (borrador de antes de este cambio, o creado por otra vía) hace lo mismo que
// un borrador nuevo, envolviendo el texto encima de lo que ya había.
function updateExistingBody(agentText: string, existing: GraphMessageBody): GraphMessageBody {
  const contentType = existing.contentType === 'text' ? 'text' : 'html'
  const content = existing.content ?? ''
  const wrapped = wrapAgentText(agentText, contentType)
  const [markerStart, markerEnd] = contentType === 'text' ? [TEXT_START, TEXT_END] : [HTML_START, HTML_END]

  const replaced = replaceBetween(content, markerStart, markerEnd, wrapped)
  if (replaced !== null) return { contentType, content: replaced }
  return { contentType, content: contentType === 'text' ? `${wrapped}\n\n${content}` : `${wrapped}<br>${content}` }
}

async function patchDraftBody(mailboxPath: string, token: string, draftId: string, merged: GraphMessageBody): Promise<void> {
  const response = await fetch(`${GRAPH_BASE}/users/${mailboxPath}/messages/${encodeURIComponent(draftId)}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: { contentType: merged.contentType, content: merged.content } }),
  })
  if (!response.ok) throw new Error(`Graph update de borrador: ${response.status} ${await response.text()}`)
}

// Busca un borrador de Reply All sin enviar ya existente para esta conversación
// -- asume que si existe, lo creó este mismo flujo en un intento anterior (hoy
// nadie más redacta a mano en el buzón compartido antes de este paso).
async function findExistingDraft(mailboxPath: string, token: string, conversationId: string): Promise<GraphDraft | null> {
  const escapedConversationId = conversationId.replace(/'/g, "''")
  const url = `${GRAPH_BASE}/users/${mailboxPath}/mailFolders/drafts/messages`
    + `?$filter=${encodeURIComponent(`conversationId eq '${escapedConversationId}'`)}`
    + '&$select=id,body,webLink,toRecipients,ccRecipients&$top=1&$orderby=createdDateTime desc'
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
  // Si la búsqueda de duplicados falla (permiso puntual, error transitorio) no
  // tronamos toda la operación -- seguimos como si no hubiera borrador previo.
  if (!response.ok) return null
  const data = await response.json() as { value?: GraphDraft[] }
  return data.value?.[0] ?? null
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  let payload: { ticketId?: string; body?: string }
  try { payload = await req.json() } catch { return json({ error: 'JSON inválido' }, 400) }
  const ticketId = payload.ticketId
  const agentText = payload.body?.trim()
  if (!ticketId || !agentText) return json({ error: 'Faltan ticketId o body' }, 400)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const supabase = createClient(supabaseUrl, serviceRoleKey)

  // Verificación manual de membresía: esta función la llama el navegador del
  // agente directo (a diferencia de outlook-sync, que solo dispara el cron),
  // así que no hay RLS de por medio -- hay que validar el JWT a mano antes de
  // tocar Graph con el service role, igual que support_is_member() pero desde
  // una Edge Function en vez de una función de Postgres.
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!jwt) return json({ error: 'No autenticado' }, 401)
  const { data: userData, error: userError } = await supabase.auth.getUser(jwt)
  if (userError || !userData?.user) return json({ error: 'No autenticado' }, 401)
  const { data: member } = await supabase
    .from('support_members')
    .select('user_id')
    .eq('user_id', userData.user.id)
    .eq('is_active', true)
    .neq('role', 'viewer') // las cuentas de pantalla (TV) solo leen
    .maybeSingle()
  if (!member) return json({ error: 'Se requiere acceso a soporte' }, 403)

  // El "ancla" es el correo entrante real más reciente del ticket que sí vino
  // por Graph -- es al que le hacemos Reply All, igual que haría un humano
  // abriendo el último mensaje del hilo y dándole "Responder a todos".
  const { data: anchor } = await supabase
    .from('support_messages')
    .select('provider_message_id, mailbox_id, conversation_id')
    .eq('ticket_id', ticketId)
    .eq('direction', 'inbound')
    .eq('provider', 'microsoft_graph')
    .not('provider_message_id', 'is', null)
    .order('occurred_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!anchor?.provider_message_id || !anchor.mailbox_id) {
    // Ticket sin correo real de Graph que enlazar (creado a mano, o previo a
    // la ingesta automática) -- no es un error, el frontend cae a mailto:.
    return json({ graphAvailable: false })
  }

  const { data: mailbox } = await supabase
    .from('support_mailboxes')
    .select('email')
    .eq('id', anchor.mailbox_id)
    .maybeSingle()
  if (!mailbox?.email) return json({ graphAvailable: false })

  const mailboxPath = encodeURIComponent(mailbox.email)

  try {
    const token = await getGraphToken()

    const existingDraft = anchor.conversation_id
      ? await findExistingDraft(mailboxPath, token, anchor.conversation_id)
      : null

    if (existingDraft) {
      const merged = updateExistingBody(agentText, existingDraft.body ?? {})
      await patchDraftBody(mailboxPath, token, existingDraft.id, merged)
      return json({ graphAvailable: true, webLink: existingDraft.webLink })
    }

    const messagePath = encodeURIComponent(anchor.provider_message_id)
    const createResponse = await fetch(
      `${GRAPH_BASE}/users/${mailboxPath}/messages/${messagePath}/createReplyAll`,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } },
    )
    if (!createResponse.ok) {
      throw new Error(`Graph createReplyAll: ${createResponse.status} ${await createResponse.text()}`)
    }
    const created = await createResponse.json() as GraphDraft

    const merged = buildFreshBody(agentText, created.body ?? {})
    await patchDraftBody(mailboxPath, token, created.id, merged)

    return json({ graphAvailable: true, webLink: created.webLink })
  } catch (error) {
    console.error('outlook-create-reply failed', errorMessage(error))
    return json({ error: errorMessage(error) }, 500)
  }
})
