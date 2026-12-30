import { Suspense } from 'react'
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppErrorBoundary } from './AppErrorBoundary'
import { lazyPage } from './chunkReload'

const staleChunk = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/MyTicketsPage-viejo.js'))

function renderStale() {
  const Page = lazyPage(staleChunk as () => Promise<{ default: () => null }>)
  render(<AppErrorBoundary><Suspense fallback={<p>Cargando…</p>}><Page /></Suspense></AppErrorBoundary>)
}

describe('pantalla con archivo de versión vieja', () => {
  const reload = vi.fn()
  afterEach(() => { sessionStorage.clear(); reload.mockReset(); vi.unstubAllGlobals() })

  it('recarga una vez en lugar de quedarse en blanco', async () => {
    vi.stubGlobal('location', { ...window.location, reload })
    renderStale()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(screen.getByText('Cargando…')).toBeInTheDocument()
  })

  it('si vuelve a fallar enseguida, muestra el aviso con el botón Recargar', async () => {
    vi.stubGlobal('location', { ...window.location, reload })
    sessionStorage.setItem('tik-chunk-reload-at', String(Date.now()))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    renderStale()
    expect(await screen.findByText('Hay una versión nueva de Tik')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Recargar/ })).toBeInTheDocument()
    expect(reload).not.toHaveBeenCalled()
  })
})
