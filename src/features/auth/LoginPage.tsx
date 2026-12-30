import { useCallback, useState, type FormEvent } from 'react'
import { ArrowLeft, Fingerprint, LoaderCircle, LogIn, Mail, Monitor } from 'lucide-react'
import { passkeyErrorMessage, passkeysSupported } from '../../lib/passkeys'
import { useAuth } from '../../contexts/AuthContext'
import { Alert } from '../../shared/ui'
import { AuthLayout } from './AuthLayout'

const isEmail = (value: string) => /^\S+@\S+\.\S+$/.test(value.trim())

export function LoginPage() {
  const { signIn, signInWithPasskey, sendPasswordReset } = useAuth()
  const [mode, setMode] = useState<'signin' | 'forgot'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [sentTo, setSentTo] = useState('')
  const [loading, setLoading] = useState(false)

  const switchMode = (next: 'signin' | 'forgot') => {
    setMode(next)
    setError('')
    setSentTo('')
  }

  const handleSubmit = useCallback(async (event: FormEvent) => {
    event.preventDefault()
    // Los avisos nativos de validación salen en el idioma del sistema: se valida aquí en español.
    if (!email.trim() || !password) {
      setError('Escribe tu correo y tu contraseña.')
      return
    }
    if (!isEmail(email)) {
      setError('Escribe un correo válido, por ejemplo nombre@empresa.com.')
      return
    }
    setError('')
    setLoading(true)
    try {
      await signIn(email, password)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No fue posible iniciar sesión.')
    } finally {
      setLoading(false)
    }
  }, [email, password, signIn])

  const handleReset = useCallback(async (event: FormEvent) => {
    event.preventDefault()
    if (!isEmail(email)) {
      setError('Escribe el correo con el que entras, por ejemplo nombre@empresa.com.')
      return
    }
    setError('')
    setLoading(true)
    try {
      await sendPasswordReset(email)
      setSentTo(email.trim())
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No fue posible enviar el correo.')
    } finally {
      setLoading(false)
    }
  }, [email, sendPasswordReset])

  const handlePasskey = useCallback(async () => {
    setError('')
    setLoading(true)
    try {
      await signInWithPasskey()
    } catch (caught) {
      setError(passkeyErrorMessage(caught))
    } finally {
      setLoading(false)
    }
  }, [signInWithPasskey])

  if (mode === 'forgot') {
    return (
      <AuthLayout title="Restablecer contraseña" description="Te enviaremos un enlace para elegir una contraseña nueva.">
        <form onSubmit={handleReset} className="mt-6 space-y-4" noValidate>
          {error && <Alert tone="danger">{error}</Alert>}
          {sentTo && (
            <Alert tone="ok">
              Si {sentTo} tiene una cuenta, el enlace ya va en camino. Ábrelo pronto; vence después de un rato.
            </Alert>
          )}
          <div>
            <label htmlFor="reset-email" className="field-label">Correo</label>
            <input id="reset-email" type="email" value={email} onChange={event => setEmail(event.target.value)} required autoComplete="username" placeholder="nombre@empresa.com" className="field h-10" />
          </div>
          <button type="submit" disabled={loading} className="btn btn-primary h-10 w-full text-sm">
            {loading ? <LoaderCircle size={15} className="animate-spin" /> : <Mail size={15} />}
            {loading ? 'Enviando…' : sentTo ? 'Enviar el enlace de nuevo' : 'Enviar enlace'}
          </button>
        </form>

        <button type="button" onClick={() => switchMode('signin')} className="btn btn-ghost mt-4 h-9 w-full text-sm">
          <ArrowLeft size={15} />
          Volver a iniciar sesión
        </button>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout title="Iniciar sesión" description="Usa el mismo correo y contraseña del dashboard.">
      <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
        {error && <Alert tone="danger">{error}</Alert>}
        <div>
          <label htmlFor="login-email" className="field-label">Correo</label>
          <input id="login-email" type="email" value={email} onChange={event => setEmail(event.target.value)} required autoComplete="username" placeholder="nombre@empresa.com" className="field h-10" />
        </div>
        <div>
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="login-password" className="field-label">Contraseña</label>
            <button type="button" onClick={() => switchMode('forgot')} className="text-xs font-medium text-accent hover:underline">
              ¿Olvidaste tu contraseña?
            </button>
          </div>
          <input id="login-password" type="password" value={password} onChange={event => setPassword(event.target.value)} required autoComplete="current-password" className="field h-10" />
        </div>
        <button type="submit" disabled={loading} className="btn btn-primary h-10 w-full text-sm">
          {loading ? <LoaderCircle size={15} className="animate-spin" /> : <LogIn size={15} />}
          {loading ? 'Entrando…' : 'Iniciar sesión'}
        </button>
      </form>

      <div className="my-6 flex items-center gap-3 text-xs text-muted">
        <span className="h-px flex-1 bg-line" />
        o
        <span className="h-px flex-1 bg-line" />
      </div>

      {passkeysSupported() && (
        <button type="button" onClick={() => void handlePasskey()} disabled={loading} className="btn mb-2 h-10 w-full text-sm">
          <Fingerprint size={15} className="text-muted" />
          Entrar con passkey
        </button>
      )}

      <button type="button" disabled aria-describedby="microsoft-unavailable" className="btn h-10 w-full text-sm">
        <Monitor size={15} className="text-muted" />
        Continuar con Microsoft
      </button>
      <p id="microsoft-unavailable" className="mt-2 text-center text-xs text-muted">El acceso con Microsoft todavía no está disponible.</p>
    </AuthLayout>
  )
}

export default LoginPage
