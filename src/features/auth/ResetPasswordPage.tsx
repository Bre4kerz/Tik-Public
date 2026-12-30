import { useCallback, useState, type FormEvent } from 'react'
import { KeyRound, LoaderCircle } from 'lucide-react'
import { useAuth } from '../../contexts/AuthContext'
import { Alert } from '../../shared/ui'
import { AuthLayout } from './AuthLayout'

const MIN_PASSWORD_LENGTH = 8

/** Aparece al abrir el enlace de restablecer contraseña del correo, antes de la app. */
export function ResetPasswordPage() {
  const { user, updatePassword, signOut } = useAuth()
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const handleSubmit = useCallback(async (event: FormEvent) => {
    event.preventDefault()
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Usa al menos ${MIN_PASSWORD_LENGTH} caracteres.`)
      return
    }
    if (password !== confirmation) {
      setError('Las dos contraseñas no coinciden.')
      return
    }
    setError('')
    setSaving(true)
    try {
      await updatePassword(password)
      // Al guardarla, el contexto sale del modo de recuperación y se abre la app.
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No fue posible guardar la contraseña.')
      setSaving(false)
    }
  }, [password, confirmation, updatePassword])

  return (
    <AuthLayout
      title="Elige una contraseña nueva"
      description={<>Para <span className="font-medium text-fg">{user?.email}</span>. Seguirás con la sesión iniciada al guardarla.</>}
    >
      <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
        {error && <Alert tone="danger">{error}</Alert>}
        <div>
          <label htmlFor="new-password" className="field-label">Contraseña nueva</label>
          <input id="new-password" type="password" value={password} onChange={event => setPassword(event.target.value)} required minLength={MIN_PASSWORD_LENGTH} autoComplete="new-password" aria-describedby="new-password-hint" className="field h-10" />
          <p id="new-password-hint" className="mt-1 text-xs text-muted">Al menos {MIN_PASSWORD_LENGTH} caracteres.</p>
        </div>
        <div>
          <label htmlFor="confirm-password" className="field-label">Confirma la contraseña nueva</label>
          <input id="confirm-password" type="password" value={confirmation} onChange={event => setConfirmation(event.target.value)} required autoComplete="new-password" className="field h-10" />
        </div>
        <button type="submit" disabled={saving} className="btn btn-primary h-10 w-full text-sm">
          {saving ? <LoaderCircle size={15} className="animate-spin" /> : <KeyRound size={15} />}
          {saving ? 'Guardando…' : 'Guardar contraseña nueva'}
        </button>
      </form>

      <button type="button" onClick={() => void signOut()} disabled={saving} className="btn btn-ghost mt-4 h-9 w-full text-sm">
        Cancelar y cerrar sesión
      </button>
    </AuthLayout>
  )
}

export default ResetPasswordPage
