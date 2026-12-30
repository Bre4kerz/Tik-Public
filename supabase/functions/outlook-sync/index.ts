// supabase/functions/outlook-sync/index.ts
//
// Fase 1 (docs/correo.md) -- ya crea tickets reales para
// remitentes conocidos que además pasan la clasificación de intención (Claude
// Haiku 4.5), y el hilo (conversationId) tiene prioridad sobre la clasificación:
// una respuesta a un ticket existente nunca se vuelve a clasificar ni puede caer
// en triage por confianza baja -- eso solo aplica a hilos nuevos. Un remitente
// interno reconocido (miembro de soporte) respondiendo en un hilo conocido se
// agrega como nota interna automática. Un remitente o dominio marcado como
// "ignorado" en Configuración -> Remitentes ignorados (tabla
// support_ignored_senders) se descarta antes de clasificar -- ni gasta la
// llamada a Claude ni llega a needs_triage. La misma clasificación también
// regresa "recommended_action": una sugerencia corta para el técnico (p. ej.
// "Revisar los recursos del servidor"), guardada en
// support_tickets.ai_recommendation solo para tickets nuevos -- no es un
// resumen, y una respuesta sobre un hilo existente no la vuelve a generar
// (misma razón que con la clasificación: el hilo ya no se reclasifica).
// Lo que sigue faltando, marcado con TODO:
//   - Reemplazar el listado plano por /messages/delta y persistir el cursor
//     (sin esto se reprocesan los mismos ~25 mensajes en cada corrida --
//     ya está resuelto que no duplique tickets, pero sigue siendo trabajo de más).
//   - In-Reply-To/References para el hilo -- hoy solo se usa conversationId
//     y el folio [TIK-000123] en el asunto.
//
// Manejo de errores (bug real, visto en producción de prueba): antes, CUALQUIER
// excepción -- incluyendo un "Gateway Timeout" transitorio de Graph o de la API
// de Claude -- tumbaba la función entera y ponía TODOS los buzones activos en
// status='error', deshabilitando el sync hasta que alguien lo reactivara a mano
// por SQL. Con el cron corriendo cada 5 min, un solo hipo de red dejaba la
// bandeja sin procesar correos por horas hasta que alguien se diera cuenta.
// Ahora cada buzón se procesa en su propio try/catch: un error en un buzón
// (Graph, Claude, la base) se guarda en su propio last_error para que quede
// visible, pero el buzón NO se desactiva -- sigue 'active' y la siguiente
// corrida (5 min después) lo vuelve a intentar sola, sin intervención manual.
// Un error de otro buzón tampoco detiene el procesamiento de los demás.
//
// Secrets requeridos (`supabase secrets set ...`, nunca como VITE_*):
//   MS_GRAPH_TENANT_ID, MS_GRAPH_CLIENT_ID, MS_GRAPH_CLIENT_SECRET, ANTHROPIC_API_KEY
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY los inyecta Supabase automáticamente.

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { areaFor, recipientArea, type SupportArea } from './area.ts'
import { buildBatch, catchUpSince, isDataError } from './batch.ts'
import { CLEAN_JSON_SCHEMA, CLEAN_SYSTEM, isExtractive, stripFixed, withoutQuotedThread } from './clean.ts'

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0'
const CLASSIFICATION_MODEL = 'claude-haiku-4-5'
const CONFIDENCE_THRESHOLD = 0.7

// Los errores de Supabase/Postgrest son objetos planos ({message, details, hint, code}),
// no instancias de Error -- `String(error)` sobre esos da "[object Object]" y se pierde
// el mensaje real. Esto extrae el mensaje sin importar la forma del error.
function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && 'message' in error && typeof (error as { message: unknown }).message === 'string') {
    return (error as { message: string }).message
  }
  return String(error)
}

type GraphRecipient = { emailAddress?: { address?: string; name?: string } }

type GraphMessage = {
  id: string
  internetMessageId: string
  conversationId: string
  subject: string
  from?: GraphRecipient
  toRecipients?: GraphRecipient[]
  ccRecipients?: GraphRecipient[]
  body?: { contentType?: string; content?: string }
  // Solo lo nuevo de este correo, sin el hilo citado (Graph lo separa).
  uniqueBody?: { contentType?: string; content?: string }
  receivedDateTime: string
  sentDateTime?: string
  parentFolderId?: string
  isDraft: boolean
}

type IngestResult = {
  status: 'imported' | 'needs_triage'
  reason?: string
  ticket_id?: string
  ticket_number?: number
  message_id?: string
  is_new_ticket?: boolean
  as_internal_note?: boolean
}

type Classification = {
  is_support_request: boolean
  confidence: number
  category: 'incidente' | 'consulta_general' | 'comercial' | 'otro'
  suggested_priority: 'low' | 'normal' | 'high' | 'urgent'
  reasoning: string
  // Sugerencia corta y accionable para el técnico ("Revisar los recursos del
  // servidor"), NO un resumen del correo -- reasoning ya cumple ese papel
  // para la justificación de la clasificación. Se guarda tal cual en
  // support_tickets.ai_recommendation cuando el correo abre un ticket nuevo.
  recommended_action: string
  // Nivel de soporte: 1 -> Helpdesk, 2 y 3 -> Servers (ver areaFor).
  level: 1 | 2 | 3
  level_confidence: number
}

const CATEGORY_VALUES = ['incidente', 'consulta_general', 'comercial', 'otro']
const PRIORITY_VALUES = ['low', 'normal', 'high', 'urgent']

// JSON Schema construido a mano -- coincide con el JSON documentado en
// docs/correo.md -> Clasificación de intención.
const CLASSIFICATION_JSON_SCHEMA = {
  type: 'object',
  properties: {
    is_support_request: { type: 'boolean' },
    confidence: { type: 'number' },
    category: { type: 'string', enum: CATEGORY_VALUES },
    suggested_priority: { type: 'string', enum: PRIORITY_VALUES },
    reasoning: { type: 'string' },
    recommended_action: { type: 'string' },
    level: { type: 'integer', enum: [1, 2, 3] },
    level_confidence: { type: 'number' },
  },
  required: ['is_support_request', 'confidence', 'category', 'suggested_priority', 'reasoning', 'recommended_action', 'level', 'level_confidence'],
  additionalProperties: false,
}

// Llama a la API de Claude por HTTP directo (sin el SDK de Anthropic) -- el mismo
// patrón que ya usamos para Microsoft Graph. Se evita el SDK a propósito: importarlo
// vía esm.sh en este runtime de Edge Functions truena de forma intermitente al
// arrancar la función (visto en la práctica, con y sin Zod de por medio), mientras
// que fetch directo a la API documentada es estable y ya está probado aquí mismo.
const CLASSIFICATION_SYSTEM = 'Eres un clasificador para la mesa de soporte de TI de una empresa. Analiza el asunto y cuerpo de un correo entrante de un contacto ya conocido y determina si es una solicitud real de soporte técnico (algo que amerita abrir o continuar un ticket) o si es otra cosa: una pregunta informal, un agradecimiento, correo comercial no relacionado a soporte, spam, etc. Si es una solicitud de soporte, agrega también "recommended_action": una recomendación MUY breve (una sola línea, a grandes rasgos) del primer paso que el técnico debería tomar -- por ejemplo, si el correo reporta lentitud en un servidor, "Revisar los recursos del servidor". No es un resumen del correo ni un diagnóstico detallado, es solo una sugerencia de por dónde empezar; si no aplica o el correo no es una solicitud de soporte, regresa una cadena vacía. Clasifica también el nivel de soporte ("level") y qué tan seguro estás de ese nivel ("level_confidence", de 0 a 1): 1 = soporte a usuario final (contraseñas y desbloqueos, Outlook u Office, impresoras, equipo de cómputo, altas y bajas de cuentas de usuario, dudas de uso); 2 = infraestructura (servidores, red, VPN, firewall, respaldos, permisos en carpetas compartidas, dominio y Active Directory, licencias); 3 = incidentes críticos o especializados (servicio caído, varios usuarios afectados, incidentes de seguridad, cambios o proyectos de infraestructura, lo que nivel 2 no pudo resolver). Responde siempre en el formato solicitado, en español.'

async function callClaude(system: string, content: string, schema: object): Promise<unknown> {
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!apiKey) throw new Error('Falta ANTHROPIC_API_KEY en los secrets de la función')

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: CLASSIFICATION_MODEL,
      max_tokens: 1024,
      system,
      messages: [{ role: 'user', content }],
      output_config: { format: { type: 'json_schema', schema } },
    }),
  })

  if (!response.ok) {
    throw new Error(`Claude respondió ${response.status}: ${await response.text()}`)
  }
  return response.json()
}

// Clasifica si un correo (ya filtrado y de remitente no vacío) es una solicitud
// de soporte real. Nunca lanza -- si Claude falla o regresa algo inesperado, cae en
// un resultado conservador que manda el mensaje a triage en vez de tronar la corrida.
async function classifyEmail(subject: string, body: string): Promise<Classification> {
  try {
    const data = await callClaude(CLASSIFICATION_SYSTEM, `Asunto: ${subject}\n\nCuerpo:\n${body}`, CLASSIFICATION_JSON_SCHEMA) as { content?: Array<{ type: string; text?: string }> }
    const textBlock = data.content?.find(block => block.type === 'text')
    if (!textBlock?.text) throw new Error('Claude no devolvió un bloque de texto con la clasificación')

    const parsed = JSON.parse(textBlock.text)
    if (typeof parsed.is_support_request !== 'boolean') throw new Error('is_support_request inválido')
    if (typeof parsed.confidence !== 'number') throw new Error('confidence inválido')
    if (!CATEGORY_VALUES.includes(parsed.category)) throw new Error('category inválido')
    if (!PRIORITY_VALUES.includes(parsed.suggested_priority)) throw new Error('suggested_priority inválido')
    if (typeof parsed.reasoning !== 'string') throw new Error('reasoning inválido')
    if (typeof parsed.recommended_action !== 'string') throw new Error('recommended_action inválido')
    if (![1, 2, 3].includes(parsed.level)) throw new Error('level inválido')
    if (typeof parsed.level_confidence !== 'number') throw new Error('level_confidence inválido')

    return {
      level: parsed.level,
      level_confidence: Math.min(1, Math.max(0, parsed.level_confidence)),
      is_support_request: parsed.is_support_request,
      confidence: Math.min(1, Math.max(0, parsed.confidence)),
      category: parsed.category,
      suggested_priority: parsed.suggested_priority,
      reasoning: parsed.reasoning,
      recommended_action: parsed.recommended_action,
    }
  } catch (error) {
    console.error('classifyEmail failed, enviando a triage por seguridad', error)
    return {
      is_support_request: false,
      confidence: 0,
      category: 'otro',
      suggested_priority: 'normal',
      recommended_action: '',
      level: 2,
      level_confidence: 0,
      reasoning: `Clasificación falló, enviado a triage automáticamente: ${errorMessage(error)}`,
    }
  }
}

// --- Respuestas a tickets resueltos/cerrados (2026-11-10) -------------------
// Antes cualquier respuesta del cliente reabría el ticket, aunque solo dijera
// "muchas gracias". Ahora la IA decide si la respuesta pide algo; si la llamada
// falla, se reabre (mejor un "gracias" reabierto de más que un problema perdido).

const REPLY_JSON_SCHEMA = {
  type: 'object',
  properties: {
    reopen: { type: 'boolean' },
    reasoning: { type: 'string' },
  },
  required: ['reopen', 'reasoning'],
  additionalProperties: false,
}

const REPLY_SYSTEM = [
  'Eres el filtro de una mesa de soporte de TI. Recibes la respuesta de un cliente a un ticket que el equipo ya marcó como resuelto o cerrado. Decide si el ticket se debe REABRIR.',
  'Reabre (reopen = true) SOLO si en este correo hay algo concreto que el equipo tiene que atender AHORA: el problema sigue o regresó, reporta un problema nuevo, hace una pregunta, pide una acción, un cambio, un acceso o información, o manda datos que el equipo pidió para poder actuar.',
  'NO reabras (reopen = false) si solo: agradece, confirma que ya funciona o que recibió algo, acusa de recibido, se despide, o avisa que ELLOS harán algo después o que más adelante definirán, revisarán o avisarán algo sin pedir nada ahora. También si es una respuesta automática (fuera de oficina, confirmación de lectura, reacción con emoji).',
  'Ejemplos que NO reabren: "Muchas gracias por el apoyo. Recibido."; "Gracias, posteriormente definimos quiénes más deben recibir los correos."; "Gracias por el aviso, lo revisamos en mayo."; "Perfecto, ya funciona."; "Enterado, quedo atento."',
  'Ejemplos que SÍ reabren: "No tengo acceso todavía."; "Ese es otro tema: ahora no imprime la impresora de recepción."; "¿Me pueden mandar la factura?"; "Les comparto el usuario que me pidieron."',
  'Si el correo no pide ni reporta nada concreto, NO reabras. En reasoning explica en una sola línea, en español, por qué.',
].join(' ')

// Solo lo nuevo de la respuesta: sin el aviso de correo externo ni el historial citado.
function newReplyText(body: string): string {
  let text = body.replace(/CAUTION:\s*This email originated from outside[\s\S]*?content is safe\.?/i, '')
  const markers = [
    /^\s*-{2,}\s*(Original Message|Mensaje original)\s*-{2,}/im,
    /^\s*_{10,}\s*$/m,
    /^\s*(De|From)\s*:.*$/im,
    /^\s*El .{5,200}escribi[oó]\s*:/im,
    /^\s*On .{5,200}wrote\s*:/im,
  ]
  let cut = text.length
  for (const marker of markers) {
    const match = marker.exec(text)
    if (match && match.index > 0 && match.index < cut) cut = match.index
  }
  text = text.slice(0, cut).trim()
  return text.slice(0, 4000) || body.slice(0, 4000)
}

type ReplyDecision = { reopen: boolean; reasoning: string }

// Nunca lanza: si Claude falla, regresa reopen = true.
async function classifyReply(ticketSubject: string, resolutionNote: string | null, subject: string, body: string): Promise<ReplyDecision> {
  try {
    const content = `Ticket: ${ticketSubject}\n`
      + (resolutionNote ? `Cómo se resolvió: ${resolutionNote}\n` : '')
      + `\nAsunto de la respuesta: ${subject}\n\nRespuesta del cliente (solo lo nuevo):\n${newReplyText(body)}`
    const data = await callClaude(REPLY_SYSTEM, content, REPLY_JSON_SCHEMA) as { content?: Array<{ type: string; text?: string }> }
    const textBlock = data.content?.find(block => block.type === 'text')
    if (!textBlock?.text) throw new Error('Claude no devolvió un bloque de texto')
    const parsed = JSON.parse(textBlock.text)
    if (typeof parsed.reopen !== 'boolean') throw new Error('reopen inválido')
    return { reopen: parsed.reopen, reasoning: typeof parsed.reasoning === 'string' ? parsed.reasoning : '' }
  } catch (error) {
    console.error('classifyReply failed, se reabre por seguridad', error)
    return { reopen: true, reasoning: `Clasificación de la respuesta falló, se reabre por seguridad: ${errorMessage(error)}` }
  }
}

// --- Cuerpo limpio (2026-11-10) ---------------------------------------------
// support_messages.body se guarda tal cual; clean_body es lo que la persona
// escribió, sin firma, avisos ni hilo citado. Claude solo puede borrar: si su
// resultado trae una línea que no estaba en el texto de entrada, se descarta y
// se guarda la limpieza fija. Nunca lanza.
async function cleanEmailBody(subject: string, source: string): Promise<string | null> {
  const fixed = stripFixed(source)
  if (!fixed) return null
  if (fixed.length < 60) return fixed
  try {
    const data = await callClaude(CLEAN_SYSTEM, `Asunto: ${subject}

Correo:
${fixed.slice(0, 12000)}`, CLEAN_JSON_SCHEMA) as { content?: Array<{ type: string; text?: string }> }
    const textBlock = data.content?.find(block => block.type === 'text')
    if (!textBlock?.text) throw new Error('Claude no devolvió un bloque de texto')
    const parsed = JSON.parse(textBlock.text)
    const cleaned = typeof parsed.body === 'string' ? stripFixed(parsed.body) : ''
    if (isExtractive(cleaned, fixed)) return cleaned
    console.warn('cleanEmailBody: el resultado no es extractivo, se usa la limpieza fija')
    return fixed
  } catch (error) {
    console.error('cleanEmailBody failed, se usa la limpieza fija', errorMessage(error))
    return fixed
  }
}

async function getGraphToken(): Promise<string> {
  const tenantId = Deno.env.get('MS_GRAPH_TENANT_ID')
  const clientId = Deno.env.get('MS_GRAPH_CLIENT_ID')
  const clientSecret = Deno.env.get('MS_GRAPH_CLIENT_SECRET')
  if (!tenantId || !clientId || !clientSecret) {
    throw new Error('Faltan MS_GRAPH_TENANT_ID / MS_GRAPH_CLIENT_ID / MS_GRAPH_CLIENT_SECRET en los secrets de la función')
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

// Sigue las páginas de Graph (@odata.nextLink) mientras `more` lo pida.
async function fetchPages(url: string, token: string, label: string, more: (page: GraphMessage[]) => boolean): Promise<GraphMessage[]> {
  const messages: GraphMessage[] = []
  let next: string | undefined = url
  while (next) {
    const response: Response = await fetch(next, {
      headers: {
        Authorization: `Bearer ${token}`,
        // Pide el cuerpo en texto plano -- support_messages.body se muestra tal cual en la
        // UI (white-space: pre-wrap), guardar HTML crudo ahí se vería roto.
        Prefer: 'outlook.body-content-type="text"',
      },
    })
    if (!response.ok) {
      throw new Error(`Graph respondió ${response.status} al listar ${label}: ${await response.text()}`)
    }
    const data: { value?: GraphMessage[]; '@odata.nextLink'?: string } = await response.json()
    const page = data.value ?? []
    messages.push(...page)
    next = more(page) ? data['@odata.nextLink'] : undefined
  }
  return messages
}

// Siempre los 25 más recientes; si desde la última corrida completa llegaron
// más (o la función estuvo caída), sigue paginando hasta alcanzar `since`.
// TODO: reemplazar por /messages/delta y persistir el cursor.
function fetchRecentMessages(token: string, mailbox: string, since: string | null): Promise<GraphMessage[]> {
  const url = `${GRAPH_BASE}/users/${encodeURIComponent(mailbox)}/mailFolders/inbox/messages`
    + '?$top=25&$orderby=receivedDateTime desc'
    + '&$select=id,internetMessageId,conversationId,subject,from,toRecipients,ccRecipients,body,uniqueBody,receivedDateTime,isDraft'
  return fetchPages(url, token, 'mensajes', page =>
    since !== null && page.length > 0 && Date.parse(page[page.length - 1].receivedDateTime) >= Date.parse(since))
}

// Respuestas del equipo (2026-10-16): no llegan a la Bandeja de entrada. Una
// regla de Outlook del buzón mueve los correos del equipo a otra carpeta
// (la carpeta del equipo) y las respuestas del dueño del buzón se quedan en
// Elementos enviados. Por eso, además de la Bandeja, se leen los correos
// recientes del resto del buzón -- sin Borradores, Eliminados ni No deseado --
// y se procesan SOLO si pertenecen a un hilo que ya es ticket (nunca crean
// tickets ni triage). La ventana es de 6 h: el cron corre cada 5 min y lo ya
// procesado se salta por su registro en support_email_intake.
const OTHER_FOLDERS_WINDOW_MS = 6 * 60 * 60 * 1000
const EXCLUDED_WELL_KNOWN_FOLDERS = ['inbox', 'drafts', 'deleteditems', 'junkemail']

async function fetchRecentOtherFolderMessages(token: string, mailbox: string, since: string | null): Promise<GraphMessage[]> {
  const base = `${GRAPH_BASE}/users/${encodeURIComponent(mailbox)}`
  const headers = { Authorization: `Bearer ${token}`, Prefer: 'outlook.body-content-type="text"' }

  const excluded = new Set<string>()
  for (const wellKnown of EXCLUDED_WELL_KNOWN_FOLDERS) {
    const response = await fetch(`${base}/mailFolders/${wellKnown}?$select=id`, { headers })
    if (response.ok) excluded.add((await response.json()).id)
  }

  const windowStart = new Date(Date.now() - OTHER_FOLDERS_WINDOW_MS).toISOString()
  const from = since !== null && since < windowStart ? since : windowStart
  const url = `${base}/messages?$filter=${encodeURIComponent(`receivedDateTime ge ${from}`)}`
    + '&$orderby=receivedDateTime desc&$top=50'
    + '&$select=id,internetMessageId,conversationId,subject,from,toRecipients,ccRecipients,body,uniqueBody,receivedDateTime,sentDateTime,parentFolderId,isDraft'
  const messages = await fetchPages(url, token, 'otras carpetas', () => true)
  return messages.filter(message => !excluded.has(message.parentFolderId ?? ''))
}

type IgnoreRule = { match_type: 'sender' | 'domain'; pattern: string }

// Correos de remitentes/dominios marcados como "ignorar" en Configuración ->
// Remitentes ignorados (support_ignored_senders, administrado desde
// IgnoredSendersSettingsPage). Se resuelve una sola vez por corrida
// (buildIgnoreMatcher), no por mensaje.
function buildIgnoreMatcher(rules: IgnoreRule[]): (senderEmail: string) => boolean {
  const senders = new Set(rules.filter(rule => rule.match_type === 'sender').map(rule => rule.pattern))
  const domains = new Set(rules.filter(rule => rule.match_type === 'domain').map(rule => rule.pattern))
  return (senderEmail: string) => {
    const normalized = senderEmail.toLowerCase()
    if (senders.has(normalized)) return true
    const domain = normalized.split('@')[1]
    if (!domain) return false
    // Una regla de dominio cubre también sus subdominios: los reportes DMARC
    // de Cisco llegan desde alln-inbound-i.cisco.com, alln-inbound-g...  --
    // una letra distinta por servidor. Sin esto haría falta una regla por
    // subdominio y siempre faltaría el siguiente.
    return [...domains].some(pattern => domain === pattern || domain.endsWith(`.${pattern}`))
  }
}

// Buzones automáticos de rebote/reporte: nunca son una solicitud de soporte,
// y cambian de subdominio constantemente, así que no tiene caso administrarlos
// como reglas en Configuración.
const AUTOMATED_LOCAL_PARTS = new Set(['mailer-daemon', 'postmaster', 'bounce', 'bounces'])

function isAutomatedSender(senderEmail: string): boolean {
  return AUTOMATED_LOCAL_PARTS.has(senderEmail.toLowerCase().split('@')[0])
}

// Filtros duros mínimos -- cubre rebotes y buzones automáticos (isAutomatedSender),
// pero todavía no fuera de oficina ni
// remitentes de listas de distribución (ver Fase 1 del doc para la lista completa).
//
// `watchRecipient` es el caso de prueba: cuando el buzón sincronizado es uno
// personal que recibe copias vía una lista de distribución sin resolver
// (ver support_mailboxes.watch_recipient), solo deja pasar mensajes que
// traigan esa dirección en To/Cc -- en un buzón compartido real se deja en
// null y no filtra nada.
//
// `isIgnoredSender` filtra ANTES de clasificar con Claude -- un remitente
// ignorado (p. ej. un OTP automático que se repite) ni siquiera
// gasta la llamada a la API, y nunca llega a needs_triage.
function shouldSkip(message: GraphMessage, watchRecipient: string | null, isIgnoredSender: (senderEmail: string) => boolean): boolean {
  if (message.isDraft) return true
  const senderEmail = message.from?.emailAddress?.address
  if (!senderEmail) return true
  if (isAutomatedSender(senderEmail)) return true
  if (isIgnoredSender(senderEmail)) return true

  if (watchRecipient) {
    const needle = watchRecipient.toLowerCase()
    const recipients = [...(message.toRecipients ?? []), ...(message.ccRecipients ?? [])]
    const isWatched = recipients.some(r => r.emailAddress?.address?.toLowerCase() === needle)
    if (!isWatched) return true
  }

  return false
}

// verify_jwt ya validó la firma del token en el gateway; aquí solo se exige el rol.
function isServiceRole(req: Request): boolean {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  try {
    return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'service_role'
  } catch {
    return false
  }
}

serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 })
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const supabase = createClient(supabaseUrl, serviceRoleKey)

  // Relleno de clean_body para correos ya guardados: POST {"backfillCleanDays": N}
  // solo con un token de rol service_role (no lo manda la app).
  const payload = await req.clone().json().catch(() => null) as { backfillCleanDays?: number } | null
  // Prueba de la decisión de reapertura, sin tocar ningún ticket:
  // POST {"testReplies": [{"ticketSubject": "...", "text": "..."}]} con token service_role.
  const testReplies = (payload as { testReplies?: Array<{ ticketSubject?: string; text?: string }> } | null)?.testReplies
  if (Array.isArray(testReplies)) {
    if (!isServiceRole(req)) return Response.json({ error: 'No autorizado' }, { status: 403 })
    const results = []
    for (const sample of testReplies.slice(0, 20)) {
      const decision = await classifyReply(sample.ticketSubject ?? '', null, sample.ticketSubject ?? '', sample.text ?? '')
      results.push({ text: (sample.text ?? '').slice(0, 80), ...decision })
    }
    return Response.json({ testReplies: results })
  }

  if (payload?.backfillCleanDays) {
    if (!isServiceRole(req)) {
      return Response.json({ error: 'No autorizado' }, { status: 403 })
    }
    const days = Math.min(30, Math.max(1, Number(payload.backfillCleanDays)))
    const since = new Date(Date.now() - days * 86_400_000).toISOString()
    const { data: pending, error: pendingError } = await supabase
      .from('support_messages')
      .select('id, subject, body')
      .eq('provider', 'microsoft_graph')
      .is('clean_body', null)
      .gte('created_at', since)
      .order('created_at')
      .limit(40) // cada correo tarda 1-3 s; se llama varias veces hasta que pending sea 0
    if (pendingError) return Response.json({ error: errorMessage(pendingError) }, { status: 500 })
    let cleaned = 0
    for (const row of pending ?? []) {
      const cleanBody = await cleanEmailBody(row.subject ?? '', withoutQuotedThread(row.body))
      if (!cleanBody) continue
      const { error: updateError } = await supabase.from('support_messages').update({ clean_body: cleanBody }).eq('id', row.id)
      if (!updateError) cleaned++
    }
    return Response.json({ backfill: true, pending: pending?.length ?? 0, cleaned })
  }

  const { data: mailboxes, error: mailboxError } = await supabase
    .from('support_mailboxes')
    .select('id, email, watch_recipient, last_synced_at')
    .eq('status', 'active')

  if (mailboxError) {
    console.error('outlook-sync failed to list mailboxes', mailboxError)
    return Response.json({ error: errorMessage(mailboxError) }, { status: 500 })
  }
  if (!mailboxes?.length) {
    return Response.json({ ticketsCreated: 0, triaged: 0, skipped: 0, note: 'No hay buzones activos en support_mailboxes' })
  }

  // Reglas de "ignorar" configuradas en Configuración -> Remitentes ignorados.
  // Se resuelven una sola vez por corrida, no por mensaje.
  // Sin la lista no se procesa nada: con ella vacía entraría todo el correo basura.
  const { data: ignoreRules, error: ignoreError } = await supabase.from('support_ignored_senders').select('match_type, pattern')
  if (ignoreError) {
    console.error('outlook-sync failed to list ignored senders', ignoreError)
    return Response.json({ error: errorMessage(ignoreError) }, { status: 500 })
  }
  const isIgnoredSender = buildIgnoreMatcher((ignoreRules ?? []) as IgnoreRule[])

  // Dirección del buzón de cada área (soporte -> servers, helpdesk -> helpdesk).
  const { data: areaAddresses, error: areaAddressesError } = await supabase.from('support_area_addresses').select('address, area')
  if (areaAddressesError) return Response.json({ error: errorMessage(areaAddressesError) }, { status: 500 })
  const areaByAddress = new Map((areaAddresses ?? []).map(row => [row.address as string, row.area as SupportArea]))

  // El token es compartido por todos los buzones -- si Graph no lo entrega no hay
  // nada que ningún buzón pueda hacer esta corrida. No se desactiva ningún buzón
  // por esto: es exactamente el tipo de falla transitoria (Graph caído, secret
  // rotado a medias) que se resuelve sola en la siguiente corrida 5 min después.
  let token: string
  try {
    token = await getGraphToken()
  } catch (error) {
    const message = errorMessage(error)
    console.error('outlook-sync failed to get Graph token', message)
    await supabase.from('support_mailboxes').update({ last_error: message }).eq('status', 'active')
    return Response.json({ error: message }, { status: 500 })
  }

  let ticketsCreated = 0
  let triaged = 0
  let skipped = 0
  const mailboxErrors: Record<string, string> = {}

  for (const mailbox of mailboxes) {
    // Cada buzón vive en su propio try/catch: un Gateway Timeout de Graph o de
    // Claude, o cualquier otro error, solo afecta a ESTE buzón -- se guarda en
    // su last_error para que quede visible, pero sigue 'active' y la siguiente
    // corrida lo reintenta sola. Antes, cualquier excepción aquí tumbaba la
    // función completa y ponía TODOS los buzones activos en status='error',
    // dejando el sync apagado hasta reactivarlo a mano por SQL.
    try {
      // El resto del buzón solo cuenta para hilos que ya son ticket (ver
      // fetchRecentOtherFolderMessages). Se procesa todo junto, del más viejo al
      // más nuevo (ver batch.ts).
      const runStartedAt = new Date().toISOString()
      const since = catchUpSince(mailbox.last_synced_at, Date.now())
      const batch = buildBatch(
        await fetchRecentMessages(token, mailbox.email, since),
        await fetchRecentOtherFolderMessages(token, mailbox.email, since),
      )
      let messageError: string | null = null

      for (const { message, fromInbox } of batch) {
        // Cada correo por separado: uno que falle no detiene a los que siguen.
        try {
          if (shouldSkip(message, mailbox.watch_recipient, isIgnoredSender)) { skipped++; continue }

          // Sin Delta, cada corrida vuelve a traer los mismos últimos mensajes -- si ya se
          // procesó (importado o mandado a triage) en una corrida anterior, no se reintenta.
          const { data: existingIntake } = await supabase
            .from('support_email_intake')
            .select('id, status')
            .eq('mailbox_id', mailbox.id)
            .eq('provider_message_id', message.id)
            .maybeSingle()

          if (existingIntake && existingIntake.status !== 'queued' && existingIntake.status !== 'processing') {
            skipped++
            continue
          }

          // Ya registrado desde otra carpeta (mismo correo, otro id de Graph).
          if (message.internetMessageId) {
            const { data: sameMessage } = await supabase
              .from('support_messages')
              .select('id')
              .eq('internet_message_id', message.internetMessageId)
              .eq('mailbox_id', mailbox.id)
              .limit(1)
              .maybeSingle()
            if (sameMessage) { skipped++; continue }
          }

          const senderEmail = message.from?.emailAddress?.address ?? ''
          const senderName = message.from?.emailAddress?.name?.trim() || senderEmail
          const subject = message.subject?.trim() || '(sin asunto)'
          const body = message.body?.content?.trim() ? message.body.content : '(sin contenido)'

          // El hilo tiene prioridad sobre la clasificación: si este mensaje ya pertenece a un
          // ticket existente, no hace falta gastar una llamada a Claude -- la función de ingesta
          // (support_ingest_email_message) hace su propia verificación autoritativa de hilo antes
          // de mirar la clasificación, esto solo evita el costo de clasificar respuestas de más.
          let belongsToExistingThread = false
          let threadTicketId: string | null = null
          if (message.conversationId) {
            // Mismo criterio que la base: el mensaje más reciente del hilo manda.
            const { data: existingThreadMessage } = await supabase
              .from('support_messages')
              .select('ticket_id')
              .eq('conversation_id', message.conversationId)
              .eq('mailbox_id', mailbox.id)
              .order('created_at', { ascending: false })
              .limit(1)
              .maybeSingle()
            belongsToExistingThread = Boolean(existingThreadMessage)
            threadTicketId = existingThreadMessage?.ticket_id ?? null
          }

          // Fuera de la Bandeja de entrada solo cuentan los hilos que ya son ticket.
          if (!fromInbox && !belongsToExistingThread) { skipped++; continue }

          const classification = belongsToExistingThread ? null : await classifyEmail(subject, body)
          // La hora real del correo, no la de la sincronización.
          const occurredAt = fromInbox ? message.receivedDateTime : (message.sentDateTime ?? message.receivedDateTime)
          const passesClassification = classification
            ? classification.is_support_request && classification.confidence >= CONFIDENCE_THRESHOLD
            : false

          // ¿Reabrir si cae en un ticket resuelto/cerrado? (El correo del equipo nunca
          // reabre; eso lo decide la base.) Hilo conocido en la Bandeja de entrada ->
          // la IA de respuestas decide. Sin hilo (la base aún puede ligarlo por folio
          // o asunto) -> la clasificación normal: reabre si parece solicitud de
          // soporte o si la clasificación falló (confidence 0).
          let reopen = true
          let replyDecision: ReplyDecision | null = null
          if (fromInbox && threadTicketId) {
            const { data: threadTicket } = await supabase
              .from('support_tickets')
              .select('status, subject, resolution_note')
              .eq('id', threadTicketId)
              .maybeSingle()
            if (threadTicket && (threadTicket.status === 'resolved' || threadTicket.status === 'closed')) {
              replyDecision = await classifyReply(threadTicket.subject, threadTicket.resolution_note, subject, message.uniqueBody?.content?.trim() || body)
              reopen = replyDecision.reopen
            }
          } else if (classification) {
            reopen = classification.is_support_request || classification.confidence === 0
          }

          const recipients = [...(message.toRecipients ?? []), ...(message.ccRecipients ?? [])]
          const area = areaFor(classification, recipientArea(recipients, areaByAddress), CONFIDENCE_THRESHOLD)

          const { data: ingestData, error: ingestError } = await supabase.rpc('support_ingest_email_message_in_area', {
            p_area: area,
            p_level: classification?.level ?? null,
            p_sender_name: senderName,
            p_sender_email: senderEmail,
            p_subject: subject,
            p_body: body,
            p_mailbox_id: mailbox.id,
            p_provider_message_id: message.id,
            p_internet_message_id: message.internetMessageId,
            p_conversation_id: message.conversationId,
            p_occurred_at: occurredAt,
            p_priority: classification?.suggested_priority ?? 'normal',
            p_passes_classification: passesClassification,
            p_recommendation: classification?.recommended_action || null,
            p_reopen: reopen,
            // Para + CC: con esto la ingesta decide si un correo del equipo va
            // dirigido al cliente (se registra como respuesta) o es solo
            // coordinación interna (nota interna). Ver 20261016_team_replies_as_outbound.
            p_recipient_emails: recipients
              .map(recipient => recipient.emailAddress?.address)
              .filter((address): address is string => Boolean(address)),
          })
          // Un correo que la base rechaza por su contenido va a triage: reintentarlo
          // daría siempre lo mismo. Cualquier otro error se reintenta en la siguiente corrida.
          if (ingestError && !isDataError(ingestError)) throw ingestError
          const outcome: IngestResult = ingestError
            ? { status: 'needs_triage', reason: `rechazado por la base: ${ingestError.message}`, ticket_id: threadTicketId ?? undefined }
            : ingestData as IngestResult

          const { error: intakeError } = await supabase
            .from('support_email_intake')
            .upsert(
              {
                mailbox_id: mailbox.id,
                provider_message_id: message.id,
                internet_message_id: message.internetMessageId,
                conversation_id: message.conversationId,
                status: outcome.status,
                ticket_id: outcome.ticket_id ?? null,
                sender_name: senderName,
                sender_email: senderEmail,
                subject,
                body,
                area,
                suggested_priority: classification?.suggested_priority ?? null,
                classification_category: classification?.category ?? null,
                classification_confidence: classification?.confidence ?? null,
                ai_recommendation: classification?.recommended_action || null,
                classification_reasoning: `${classification
                  ? `${classification.reasoning} [L${classification.level}, ${Math.round(classification.level_confidence * 100)}%]${outcome.reason ? ` [${outcome.reason}]` : ''}`
                  : replyDecision
                    ? `Respuesta a ticket resuelto/cerrado: ${replyDecision.reopen ? 'SE REABRE' : 'NO se reabre'} — ${replyDecision.reasoning}`
                    : `Ya pertenecía a un hilo existente, no se volvió a clasificar${outcome.reason ? ` [${outcome.reason}]` : ''}.`
                } — Remitente: ${senderName} <${senderEmail}>`,
                received_at: occurredAt,
                processed_at: new Date().toISOString(),
              },
              { onConflict: 'mailbox_id,provider_message_id' },
            )

          if (intakeError) throw intakeError

          // Versión limpia del mensaje recién registrado. Un error aquí no frena la
          // sincronización: el mensaje se queda solo con body, como antes.
          if (outcome.message_id && outcome.reason !== 'already_ingested') {
            const source = message.uniqueBody?.content?.trim() || withoutQuotedThread(body)
            const cleanBody = await cleanEmailBody(subject, source)
            if (cleanBody) {
              const { error: cleanError } = await supabase.from('support_messages').update({ clean_body: cleanBody }).eq('id', outcome.message_id)
              if (cleanError) console.error('No se pudo guardar clean_body', errorMessage(cleanError))
            }
          }

          if (outcome.status === 'imported') ticketsCreated++
          else triaged++
        } catch (error) {
          messageError = errorMessage(error)
          console.error(`outlook-sync failed for message ${message.id}`, messageError)
        }
      }

      // Con algún correo fallido no se avanza last_synced_at: la siguiente corrida
      // vuelve a leer desde la misma fecha y lo reintenta (tope: 7 días).
      if (messageError) throw new Error(messageError)

      await supabase
        .from('support_mailboxes')
        .update({ last_synced_at: runStartedAt, last_error: null })
        .eq('id', mailbox.id)
    } catch (error) {
      const message = errorMessage(error)
      console.error(`outlook-sync failed for mailbox ${mailbox.email}`, message)
      mailboxErrors[mailbox.email] = message
      await supabase
        .from('support_mailboxes')
        .update({ last_error: message })
        .eq('id', mailbox.id)
      // No se desactiva el buzón (status sigue 'active') -- la siguiente corrida,
      // 5 min después, lo vuelve a intentar sola. Se sigue con el resto de los
      // buzones en vez de abortar toda la corrida.
    }
  }

  return Response.json({
    ticketsCreated,
    triaged,
    skipped,
    ...(Object.keys(mailboxErrors).length ? { mailboxErrors } : {}),
  })
})
