import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { isChunkLoadError } from './chunkReload'

type Props = { children: ReactNode; fullScreen?: boolean }
type State = { error: Error | null }

/**
 * Si una pantalla se cae, en vez de dejar la app en blanco muestra un aviso con
 * el estilo de la app y un botón para recargar. `fullScreen` = fuera del AppShell.
 */
export class AppErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Tik: una pantalla se cayó', error, info.componentStack)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    const newVersion = isChunkLoadError(error)
    const card = (
      <section className="panel mx-auto w-full max-w-md px-6 py-8 text-center" role="alert">
        <span className="mx-auto mb-3 inline-flex h-10 w-10 items-center justify-center rounded-control bg-warn/15 text-warn ring-1 ring-inset ring-warn/30">
          <AlertTriangle size={18} aria-hidden="true" />
        </span>
        <h1 className="text-lg font-semibold text-fg">{newVersion ? 'Hay una versión nueva de Tik' : 'Algo salió mal en esta pantalla'}</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          {newVersion
            ? 'Esta pestaña tenía la versión anterior. Recarga para continuar con la nueva.'
            : 'Recarga la página para continuar. Si vuelve a pasar, avísale a soporte.'}
        </p>
        {!newVersion && <p className="data mt-3 break-words text-xs text-muted">{error.message}</p>}
        <div className="mt-5 flex justify-center gap-2">
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}><RefreshCw size={15} aria-hidden="true" /> Recargar</button>
          <a className="btn no-underline" href="/tickets">Ir a la cola</a>
        </div>
      </section>
    )
    return this.props.fullScreen ? <main className="grid min-h-screen place-items-center p-4">{card}</main> : <div className="py-10">{card}</div>
  }
}
