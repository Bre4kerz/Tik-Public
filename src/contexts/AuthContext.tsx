/* oxlint-disable react/only-export-components -- provider and its hook form one public module */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import type { SupportMember } from '../features/tickets/types'

type AuthContextValue = {
  session: Session | null
  user: User | null
  member: SupportMember | null
  /** Rol superuser del CMDB: el único que administra los accesos y equipos. */
  isSuperadmin: boolean
  loading: boolean
  accessLoading: boolean
  refreshMember: () => Promise<void>
  signIn: (email: string, password: string) => Promise<void>
  signInWithPasskey: () => Promise<void>
  /** True al abrir el enlace de restablecer contraseña del correo, hasta guardar una nueva. */
  passwordRecovery: boolean
  sendPasswordReset: (email: string) => Promise<void>
  updatePassword: (password: string) => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [member, setMember] = useState<SupportMember | null>(null)
  const [isSuperadmin, setIsSuperadmin] = useState(false)
  const [accessLoading, setAccessLoading] = useState(true)
  // El enlace llega con #...type=recovery; Supabase también emite PASSWORD_RECOVERY, pero
  // puede dispararse antes de que exista el listener de abajo, así que se lee también la URL.
  const [passwordRecovery, setPasswordRecovery] = useState(() => window.location.hash.includes('type=recovery'))

  const refreshMember = useCallback(async () => {
    const userId = session?.user.id
    if (!userId) {
      setMember(null)
      setAccessLoading(false)
      return
    }
    setAccessLoading(true)
    const { data, error } = await supabase
      .from('support_members')
      .select('*')
      .eq('user_id', userId)
      .eq('is_active', true)
      .maybeSingle()
    if (error) {
      console.error('No fue posible comprobar el acceso de soporte:', error)
      setMember(null)
    } else {
      setMember((data as SupportMember | null) ?? null)
    }
    const { data: superadmin } = await supabase.rpc('support_is_superadmin')
    setIsSuperadmin(superadmin === true)
    setAccessLoading(false)
  }, [session?.user.id])

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setLoading(false)
    })
    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true)
      setSession(nextSession)
      if (!nextSession) { setMember(null); setPasswordRecovery(false) }
    })
    return () => listener.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    // Loading membership is the external synchronization performed by this effect.
    // oxlint-disable-next-line react/set-state-in-effect
    void refreshMember()
  }, [refreshMember])

  const signIn = useCallback(async (email: string, password: string) => {
    setAccessLoading(true)
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) {
      setAccessLoading(false)
      throw error
    }
  }, [])

  // Passkey descubrible: el navegador muestra las passkeys de este sitio, sin pedir correo.
  // Solo entra quien ya registró una (menú de usuario → Passkeys); nunca crea cuentas.
  const signInWithPasskey = useCallback(async () => {
    setAccessLoading(true)
    const { error } = await supabase.auth.signInWithPasskey()
    if (error) {
      setAccessLoading(false)
      throw error
    }
  }, [])

  // El correo regresa a este mismo sitio (permitido en Supabase Auth → Redirect URLs).
  const sendPasswordReset = useCallback(async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/`,
    })
    if (error) throw error
  }, [])

  const updatePassword = useCallback(async (password: string) => {
    const { error } = await supabase.auth.updateUser({ password })
    if (error) throw error
    setPasswordRecovery(false)
    // Quita de la barra de direcciones los tokens de recuperación ya usados.
    window.history.replaceState(null, '', window.location.pathname)
  }, [])

  const signOut = useCallback(async () => {
    setMember(null)
    await supabase.auth.signOut({ scope: 'local' })
  }, [])

  const value = useMemo<AuthContextValue>(() => ({
    session,
    user: session?.user ?? null,
    member,
    isSuperadmin,
    loading,
    accessLoading,
    refreshMember,
    signIn,
    signInWithPasskey,
    passwordRecovery,
    sendPasswordReset,
    updatePassword,
    signOut,
  }), [session, member, isSuperadmin, loading, accessLoading, refreshMember, signIn, signInWithPasskey, passwordRecovery, sendPasswordReset, updatePassword, signOut])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth debe usarse dentro de AuthProvider')
  return context
}
