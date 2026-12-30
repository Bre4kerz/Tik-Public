import { useCallback, useEffect, useState } from 'react'
import { Fingerprint, KeyRound, Plus, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { passkeyErrorMessage, passkeysSupported } from '../../lib/passkeys'
import { Alert, Modal } from '../../shared/ui'

type Passkey = { id: string; friendly_name?: string; created_at: string; last_used_at?: string }

const formatDate = (iso: string) => new Date(iso).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })

/** Las passkeys propias de quien inició sesión: verlas, agregar (este equipo o el celular) y quitar. */
export function PasskeysModal({ onClose }: { onClose: () => void }) {
  const [passkeys, setPasskeys] = useState<Passkey[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const supported = passkeysSupported()

  const load = useCallback(async () => {
    setLoading(true)
    const { data, error: listError } = await supabase.auth.passkey.list()
    if (listError) setError(passkeyErrorMessage(listError))
    else setPasskeys(data ?? [])
    setLoading(false)
  }, [])

  // Cargar la lista al abrir es la sincronización externa de este efecto.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => { void load() }, [load])

  const add = async () => {
    setBusy(true)
    setError('')
    setNotice('')
    const { error: registerError } = await supabase.auth.registerPasskey()
    if (registerError) {
      const message = passkeyErrorMessage(registerError)
      if (message) setError(message)
    } else {
      setNotice('Passkey agregada. La próxima vez usa "Entrar con passkey" en la pantalla de inicio.')
      await load()
    }
    setBusy(false)
  }

  const remove = async (passkeyId: string) => {
    setBusy(true)
    setError('')
    setNotice('')
    const { error: deleteError } = await supabase.auth.passkey.delete({ passkeyId })
    if (deleteError) setError(passkeyErrorMessage(deleteError))
    else await load()
    setConfirmingId(null)
    setBusy(false)
  }

  return (
    <Modal
      title="Passkeys"
      subtitle="Entra con tu huella, rostro, PIN o celular en lugar de la contraseña"
      icon={<Fingerprint size={16} />}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn">Cerrar</button>
          <button type="button" onClick={() => void add()} disabled={busy || !supported} className="btn btn-primary">
            <Plus size={14} />
            Agregar passkey
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {!supported && <Alert tone="danger">Este navegador no es compatible con passkeys.</Alert>}
        {error && <Alert tone="danger">{error}</Alert>}
        {notice && <Alert tone="ok">{notice}</Alert>}

        {loading ? (
          <div className="h-16 animate-pulse rounded-control bg-raised/60" aria-hidden="true" />
        ) : passkeys.length === 0 ? (
          <p className="rounded-control border border-dashed border-line px-4 py-6 text-center text-sm text-muted">
            Todavía no tienes passkeys. Agrega una desde este equipo, o elige tu celular en el aviso del navegador.
          </p>
        ) : (
          <ul className="divide-y divide-line rounded-control border border-line">
            {passkeys.map(passkey => (
              <li key={passkey.id} className="flex items-center gap-3 px-3 py-2.5">
                <KeyRound size={16} className="flex-shrink-0 text-muted" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-fg">{passkey.friendly_name || 'Passkey'}</span>
                  <span className="block text-xs text-muted">
                    Agregada el {formatDate(passkey.created_at)}, {passkey.last_used_at ? `usada por última vez el ${formatDate(passkey.last_used_at)}` : 'sin usar todavía'}
                  </span>
                </span>
                {confirmingId === passkey.id ? (
                  <span className="flex items-center gap-1">
                    <button type="button" onClick={() => setConfirmingId(null)} disabled={busy} className="btn btn-ghost h-7 px-2 text-xs">Cancelar</button>
                    <button type="button" onClick={() => void remove(passkey.id)} disabled={busy} className="btn h-7 px-2 text-xs text-danger">Quitar</button>
                  </span>
                ) : (
                  <button type="button" onClick={() => setConfirmingId(passkey.id)} disabled={busy} className="btn-icon" aria-label={`Quitar ${passkey.friendly_name || 'passkey'}`}>
                    <Trash2 size={14} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        <p className="text-xs text-muted">Tus passkeys funcionan en Tik y en DS. Tu contraseña sigue funcionando.</p>
      </div>
    </Modal>
  )
}

export default PasskeysModal
