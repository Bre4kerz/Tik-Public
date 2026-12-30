import { Suspense, type ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { Database, ShieldAlert } from 'lucide-react'
import { AuthProvider, useAuth } from '../contexts/AuthContext'
import { supabaseConfigured } from '../lib/supabase'
import { LoginPage } from '../features/auth/LoginPage'
import { AppShell } from '../shared/AppShell'
import GlassBackdrop from '../shared/glass/GlassBackdrop'
import { LoadingScreen } from '../shared/ui'
import { lazyPage } from '../shared/chunkReload'
import { AppErrorBoundary } from '../shared/AppErrorBoundary'
import { TicketQueuePage } from '../features/tickets/pages/TicketQueuePage'

// La cola es la primera pantalla y va en el paquete principal; el resto se
// descarga al abrirla. El modo pantalla en especial arrastra WebGL (ogl).
const NewTicketPage = lazyPage(() => import('../features/tickets/pages/NewTicketPage').then(module => ({ default: module.NewTicketPage })))
const TicketDetailPage = lazyPage(() => import('../features/tickets/pages/TicketDetailPage').then(module => ({ default: module.TicketDetailPage })))
const MyTicketsPage = lazyPage(() => import('../features/tickets/pages/MyTicketsPage').then(module => ({ default: module.MyTicketsPage })))
const WallboardPage = lazyPage(() => import('../features/tickets/pages/WallboardPage').then(module => ({ default: module.WallboardPage })))
const AnalyticsPage = lazyPage(() => import('../features/analytics/AnalyticsPage').then(module => ({ default: module.AnalyticsPage })))
const AccessPage = lazyPage(() => import('../features/access/AccessPage').then(module => ({ default: module.AccessPage })))
const TicketAgeSettingsPage = lazyPage(() => import('../features/settings/TicketAgeSettingsPage').then(module => ({ default: module.TicketAgeSettingsPage })))
const ContactsPage = lazyPage(() => import('../features/contacts/ContactsPage').then(module => ({ default: module.ContactsPage })))
const ResetPasswordPage = lazyPage(() => import('../features/auth/ResetPasswordPage').then(module => ({ default: module.ResetPasswordPage })))
const IgnoredSendersSettingsPage = lazyPage(() => import('../features/settings/IgnoredSendersSettingsPage').then(module => ({ default: module.IgnoredSendersSettingsPage })))

/**
 * Cada ruta con su propio Suspense: mientras baja una página, la barra y el riel
 * siguen en pantalla. Si la página se cae, el aviso aparece dentro de la app en
 * vez de dejarla en blanco.
 */
function page(element: ReactNode, label = 'Cargando…') {
  return <AppErrorBoundary><Suspense fallback={<LoadingScreen label={label} />}>{element}</Suspense></AppErrorBoundary>
}

/** Tarjeta centrada para las pantallas fuera de la app (configuración y acceso pendientes). */
function CenterCard({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <main className="grid min-h-screen place-items-center p-4">
      <section className="panel w-full max-w-md px-6 py-8 text-center">
        <img className="app-logo mx-auto mb-6 h-7 w-auto" src="/logo.png" alt="Tik" />
        <span className="mx-auto mb-3 inline-flex h-10 w-10 items-center justify-center rounded-control bg-accent/15 text-accent ring-1 ring-inset ring-accent/30">{icon}</span>
        <h1 className="text-lg font-semibold text-fg">{title}</h1>
        {children}
      </section>
    </main>
  )
}

function SetupRequired() {
  return (
    <CenterCard icon={<Database size={18} />} title="Conecta Tik con Supabase">
      <p className="mt-2 text-sm text-muted">
        Crea un archivo <code className="data rounded bg-raised px-1 py-0.5 text-fg">.env</code> con <code className="data rounded bg-raised px-1 py-0.5 text-fg">VITE_SUPABASE_URL</code> y <code className="data rounded bg-raised px-1 py-0.5 text-fg">VITE_SUPABASE_ANON_KEY</code> del mismo proyecto que usa el dashboard.
      </p>
    </CenterCard>
  )
}

function AccessDenied() {
  const { user, refreshMember, signOut, accessLoading } = useAuth()
  return (
    <CenterCard icon={<ShieldAlert size={18} />} title="Tu cuenta todavía no pertenece al equipo de soporte">
      <p className="data mt-2 text-muted">{user?.email}</p>
      <p className="mt-3 text-sm text-muted">Un supervisor debe autorizarte. Si ya lo hizo, vuelve a comprobar el acceso.</p>
      <div className="mt-5 flex justify-center gap-2">
        <button type="button" className="btn" onClick={() => void signOut()}>Cerrar sesión</button>
        <button type="button" className="btn btn-primary" disabled={accessLoading} onClick={() => void refreshMember()}>
          {accessLoading ? 'Comprobando…' : 'Comprobar acceso'}
        </button>
      </div>
    </CenterCard>
  )
}

function ProtectedApp() {
  const { user, member, isSuperadmin, loading, accessLoading, passwordRecovery } = useAuth()

  if (loading) return <LoadingScreen label="Preparando Helpdesk…" />
  if (!user) return <LoginPage />
  // Antes de comprobar el acceso: cualquiera con el enlace del correo puede cambiar su contraseña.
  if (passwordRecovery) return page(<ResetPasswordPage />)
  if (accessLoading) return <LoadingScreen label="Preparando Helpdesk…" />
  if (!member) return <AccessDenied />

  // Cuenta de pantalla (TV): solo el modo pantalla; la base le niega todo lo demás.
  if (member.role === 'viewer') {
    return (
      <Routes>
        <Route path="/pantalla" element={page(<WallboardPage canExit={false} />, 'Abriendo modo pantalla…')} />
        <Route path="*" element={<Navigate to="/pantalla" replace />} />
      </Routes>
    )
  }

  return (
    <Routes>
      {/* Modo pantalla (TV): fuera de AppShell, sin barra ni riel. */}
      <Route path="/pantalla" element={page(<WallboardPage />, 'Abriendo modo pantalla…')} />
      <Route element={<AppShell />}>
        <Route index element={<Navigate to="/tickets" replace />} />
        <Route path="/tickets" element={<TicketQueuePage />} />
        <Route path="/tickets/new" element={page(<NewTicketPage />)} />
        <Route path="/tickets/:ticketId" element={page(<TicketDetailPage />, 'Cargando ticket…')} />
        <Route path="/mis-tickets" element={page(<MyTicketsPage />, 'Cargando tus tickets…')} />
        <Route path="/analytics" element={page(<AnalyticsPage />, 'Abriendo indicadores…')} />
        <Route path="/access" element={isSuperadmin ? page(<AccessPage />) : <Navigate to="/tickets" replace />} />
        <Route path="/settings/ticket-colors" element={member.role === 'supervisor' ? page(<TicketAgeSettingsPage />) : <Navigate to="/tickets" replace />} />
        <Route path="/settings/contacts" element={member.role === 'supervisor' ? page(<ContactsPage />) : <Navigate to="/tickets" replace />} />
        <Route path="/settings/ignored-senders" element={member.role === 'supervisor' ? page(<IgnoredSendersSettingsPage />) : <Navigate to="/tickets" replace />} />
        <Route path="*" element={<Navigate to="/tickets" replace />} />
      </Route>
    </Routes>
  )
}

export default function App() {
  return <>
    {/* Fondo de vidrio de DS (ondas neón en oscuro, láminas en claro), uno solo para toda la app. */}
    <GlassBackdrop />
    {supabaseConfigured ? <AuthProvider><ProtectedApp /></AuthProvider> : <SetupRequired />}
  </>
}
