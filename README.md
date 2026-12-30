# Tik · Helpdesk

Aplicación independiente para registrar y dar seguimiento a solicitudes de soporte recibidas por correo. Comparte el proyecto de Supabase, las cuentas de `auth.users` y el catálogo `cmdb_clients` con DS Services Dashboard, pero mantiene tablas, permisos y RLS propios bajo el prefijo `support_`.

## Capturas

Todos los datos de las capturas son inventados: empresas, personas, correos e IP.

**Cola de tickets:** correos por clasificar, filtros y tickets activos.

![Cola de tickets](docs/capturas/cola.jpg)

**Detalle del ticket:** conversación, notas internas y recomendación.

![Detalle del ticket](docs/capturas/ticket.jpg)

**Mis tickets:** lo asignado a cada persona, lo más urgente primero.

![Mis tickets](docs/capturas/mis-tickets.jpg)

**Indicadores:** tiempos de atención y flujo de tickets.

![Indicadores](docs/capturas/indicadores.jpg)

**Modo pantalla:** vista para el televisor del equipo.

![Modo pantalla](docs/capturas/pantalla.jpg)

**En el celular**

<img src="docs/capturas/celular.jpg" alt="Vista en el celular" width="300">

## Alcance del MVP

- Alta manual de tickets desde un correo recibido.
- Clientes compartidos con el CMDB y contactos propios de soporte.
- Estados, prioridades, responsable e historial inmutable.
- Conversación con correos recibidos, respuestas preparadas y notas internas.
- Adjuntos en un bucket privado de Supabase Storage.
- Roles independientes `agent` y `supervisor`.
- Cola con búsqueda (barra superior, atajo **S** o `/`), filtros, métricas y diseño responsive.
- Actualización en tiempo real (Supabase Realtime): la cola, el detalle y el modo pantalla muestran tickets y correos nuevos sin recargar.
- Cierre y resolución de varios tickets a la vez desde la cola (solo supervisores).
- Modo pantalla (`/pantalla`) para dejar la cola en una TV; `/pantalla?ligero` para equipos modestos.
- Panel de indicadores diarios, semanales y mensuales con exportación CSV compatible con Excel.
- Respuesta mediante `mailto:` para abrir Outlook desde la cuenta del agente.

Los clientes no inician sesión. Sólo los miembros activos de soporte pueden acceder, y todos ellos pueden consultar todos los tickets. Los supervisores también administran el acceso.

### Qué puede cambiar cada rol (lo hace cumplir la base de datos)

| Campo del ticket | Agente | Supervisor |
|---|---|---|
| Estado, prioridad, responsable, fecha agendada | Sí | Sí |
| Asunto | No | Sí |
| Cerrar o resolver varios a la vez (`support_bulk_set_status`) | No | Sí, hasta 500 por vez |
| Cliente | Nadie | Nadie |
| Contacto | Solo con **Cambiar contacto** (`support_reassign_ticket_contact`) | Igual |
| Recomendación de IA, fechas de cierre/actividad | Solo procesos del servidor | Solo procesos del servidor |

Un agente sí puede cerrar tickets uno por uno desde el detalle; lo exclusivo del supervisor es la vía masiva.

## Correo en esta versión

Tik crea un borrador interno y abre Outlook con destinatario, asunto y cuerpo prellenados. El agente agrega manualmente los adjuntos y pulsa **Enviar** en Outlook; después vuelve a Tik y usa **Registrar como enviado**.

Abrir Outlook no demuestra que un mensaje haya sido enviado o entregado. Por eso el estado guardado es `manual_confirmed`, no `delivered`. Una integración posterior con Microsoft Graph podrá reemplazar este transporte sin migrar el historial.

## Antes de usarlo

Esta copia no trae datos: todo lo específico son ejemplos que debes cambiar.

- Tik necesita la base de **DS** ya instalada: comparte usuarios y clientes.
- `.env`: tu proyecto de Supabase y la dirección de DS (`VITE_DS_URL`).
- En `supabase/migrations/`, cambia `empresa.example` por el dominio de correo de tu equipo: así se distingue un correo interno de uno de cliente.
- La entrada por correo se configura en [docs/correo.md](docs/correo.md).

## Configuración

Requisitos:

- Node.js 22 o posterior.
- Acceso al mismo proyecto Supabase que utiliza el dashboard.
- Un usuario `admin` o `superuser` existente en `cmdb_user_roles` para el bootstrap inicial.

Instala dependencias y configura el entorno:

```powershell
npm install
Copy-Item .env.example .env
```

Completa `.env` con:

```env
VITE_SUPABASE_URL=https://PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
VITE_DS_URL=https://ds.example.com
```

Sólo la anon key pública debe aparecer en variables `VITE_*`. Nunca agregues `service_role`, secretos de Microsoft o credenciales privadas al frontend.

## Base de datos

Aplica todos los archivos de `supabase/migrations/` en orden de nombre, uno por uno en el SQL Editor del mismo Supabase del dashboard (no usar `supabase db push`).

Las migraciones del 2026-10-16 tienen un orden propio por el despliegue:

1. `20261016_enable_support_realtime.sql` y `20261016_support_bulk_set_status.sql` (solo agregan; se pueden aplicar en cualquier momento).
2. Desplegar el frontend que usa `support_bulk_set_status`.
3. `20261016_restrict_ticket_columns.sql` (limita qué columnas puede cambiar el navegador).

Las del 2026-11-09 tampoco siguen el orden de nombre: aplica `20261109_support_viewer_role_enum.sql` antes que `20261109_support_viewer_role.sql`, que usa el rol que crea la primera.

La primera migración:

- crea el dominio `support_*` y sus RPC;
- habilita RLS y revoca acceso anónimo;
- permite a miembros de soporte leer `cmdb_clients`, sin modificar el CMDB;
- crea el bucket privado `support-attachments`;
- guarda los umbrales y colores de antigüedad compartidos por todo el equipo;
- convierte inicialmente a los admins y superusers CMDB existentes en supervisores de Tik.

Haz un respaldo y valida primero en un proyecto desechable. Si el bootstrap no encuentra un supervisor, agrega el primero desde SQL Editor utilizando una cuenta existente:

```sql
INSERT INTO public.support_members (user_id, email, display_name, role)
SELECT id, lower(email), split_part(email, '@', 1), 'supervisor'
FROM auth.users
WHERE lower(email) = lower('SUPERVISOR@EMPRESA.COM');
```

Después los supervisores pueden autorizar agentes desde **Accesos**.

## Diseño de la interfaz

Tik usa el mismo sistema visual que DS Services Dashboard: superficies de vidrio, tipografía IBM Plex y un tema oscuro por defecto con tema claro opcional (se guarda en `localStorage` bajo `tik.theme`).

- **Tokens:** los colores viven como canales RGB en `src/index.css` (`--c-bg`, `--c-accent`, `--c-ok`…, con valores propios para `html[data-theme='light']`) y se exponen como colores de Tailwind en `tailwind.config.js` (`bg-surface`, `text-muted`, `border-line`, `bg-accent/15`…). No uses colores fijos: si falta uno, agrégalo como token en ambos temas.
- **Clases base** (`@layer components` en `src/index.css`): `.panel`, `.glass`, `.glass-strong`, `.glass-bar`, `.btn` / `.btn-primary` / `.btn-ghost` / `.btn-danger` / `.btn-icon`, `.field`, `.field-label`, `.menu`, `.pill`, `.folio`, `.data`.
- **Componentes compartidos** (`src/shared/ui`): `Modal`, `Alert`, `Field`, `PageHeader`, `PanelHeader`, `Kpi`, `Segmented`, `StatusBadge` / `PriorityBadge`, `EmptyState` / `ErrorState` / `LoadingScreen` / `Skeleton` y `FileList`. Los efectos de vidrio (`GlassBackdrop`, `LiquidGlass`, `BorderGlow`) están en `src/shared/glass`. Las confirmaciones se piden con `useConfirm()` (`src/shared/confirm.tsx`), nunca con `window.confirm`.
- **Shell** (`src/shared/AppShell.tsx`): barra superior con búsqueda, nuevo ticket, tema y menú de usuario; riel izquierdo con las secciones Soporte y Administración (solo supervisores).
- **Clases que se arman en tiempo de ejecución** (`status-${status}`, `priority-${priority}`, `ticket-age-${level}`) están fuera de `@layer` a propósito: Tailwind purgaría de una capa las clases que no ve escritas en el código.
- **Estados y prioridades** leen las variables `--status-*-fg/bg/border` y `--priority-*-fg/bg/border`; para un color suelto usa `statusColor()` / `priorityColor()`.
- **Gráficas** (`/analytics`): series validadas para daltonismo y contraste en ambos temas (`--c-chart-created`, `--c-chart-closed`), con leyenda, tooltip y tabla oculta para lectores de pantalla.

Movimiento que se conserva a propósito y no debe quitarse en rediseños futuros:

- El pulso neón de los tickets en nivel crítico de antigüedad en la cola (`critical-ticket-pulse`) y la vista previa que pulsa en **Colores por tiempo**.
- En el modo pantalla (`src/features/tickets/pages/wallboard.css`): los glifos de neón WebGL de fondo (`NeonGlyphs`), el trazo neón que recorre cada fila, los halos de urgentes y nuevos, la entrada escalonada de filas, el "pop" de las métricas, el punto en vivo y la barra de progreso. La paginación mide la altura real de `.wallboard-row`, así que cambiar su alto cambia cuántas filas caben por página.

Todo el movimiento respeta `prefers-reduced-motion`, y el vidrio respeta `prefers-reduced-transparency`.

## Desarrollo y validación

```powershell
npm run dev
npm run typecheck
npm run lint
npm test
npm run build
```

Para Docker:

```powershell
docker build --build-arg VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co --build-arg VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY -t tik-support .
docker run --rm -p 8080:80 tik-support
```

Nginx incluye fallback a `index.html` para enlaces directos como `/tickets/:id`.

## Siguiente evolución recomendada

1. Conectar Microsoft 365 mediante OAuth separado del login.
2. Enviar con Microsoft Graph delegado y `Mail.Send` para guardar en **Enviados**.
3. Incorporar un buzón central y recepción automática de respuestas.
4. Agregar SLA, categorías, colas, notificaciones y reportes.

Los refresh tokens de Microsoft deberán permanecer cifrados exclusivamente del lado servidor; no deben guardarse en `localStorage` ni en tablas consultables desde el navegador.

## Licencia

[MIT](LICENSE). Algunas piezas visuales son de terceros y conservan su licencia:
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
