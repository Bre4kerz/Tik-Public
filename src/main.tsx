import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import './index.css'
import App from './app/App.tsx'
import { ConfirmProvider } from './shared/confirm'
import { AppErrorBoundary } from './shared/AppErrorBoundary'
import { reloadForNewVersion } from './shared/chunkReload'

// Vite avisa con este evento cuando no puede precargar un archivo (versión vieja
// en una pestaña abierta antes de un despliegue): se recarga una vez.
window.addEventListener('vite:preloadError', event => {
  if (reloadForNewVersion()) event.preventDefault()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AppErrorBoundary fullScreen>
        <ConfirmProvider>
          <App />
        </ConfirmProvider>
      </AppErrorBoundary>
    </BrowserRouter>
  </StrictMode>,
)
