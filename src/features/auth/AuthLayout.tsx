import type { ReactNode } from 'react'
import BorderGlow from '../../shared/glass/BorderGlow'
import LiquidGlass from '../../shared/glass/LiquidGlass'
import { useDocumentTheme } from '../../shared/useDocumentTheme'

const LOGO = '/logo.png'

// El brillo sigue al cursor por el borde de la tarjeta; colores del acento y los cables (igual que DS).
const GLOW_COLORS = ['rgb(106 205 238)', 'rgb(29 120 150)', 'rgb(20 150 200)']

/**
 * Marco de todas las pantallas sin sesión (iniciar sesión, restablecer contraseña): el panel
 * de marca a la izquierda y la tarjeta de vidrio con el borde de luz a la derecha.
 */
export function AuthLayout({ title, description, children }: {
  title: string
  description: ReactNode
  children: ReactNode
}) {
  const theme = useDocumentTheme()

  return (
    <div className="grid min-h-[100dvh] text-fg lg:grid-cols-[minmax(0,1fr)_minmax(420px,520px)]">
      <section className="relative hidden flex-col justify-center gap-9 p-10 pb-48 lg:flex xl:pl-24">
        <img src={LOGO} alt="Tik" className="app-logo w-full max-w-[380px]" />
        <div className="max-w-md">
          <h1 className="text-[28px] font-semibold leading-tight text-fg">Helpdesk</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-muted">
            Tickets de clientes, correos por clasificar y seguimiento del equipo en un solo lugar.
          </p>
        </div>
        <p className="absolute bottom-10 text-xs text-muted">Desarrollado por Federico Arredondo, 2026</p>
      </section>

      <main className="flex items-center justify-center px-4 py-10 sm:px-10">
        {/* La lente dibuja el vidrio; BorderGlow solo agrega el borde que sigue al cursor. */}
        <LiquidGlass className="w-full max-w-sm" bezel={20} refraction={14} blur={20}>
          <BorderGlow
            className="w-full"
            backgroundColor="transparent"
            borderRadius={10}
            glowColor="195 80 67"
            glowRadius={36}
            glowIntensity={1.1}
            edgeSensitivity={28}
            coneSpread={25}
            colors={GLOW_COLORS}
            surface={theme}
            animated
          >
            <div className="p-6 sm:p-8">
              <img src={LOGO} alt="Tik" className="app-logo mb-8 h-9 w-auto object-contain lg:hidden" />
              {/* El h1 del panel de marca se oculta debajo de lg; ahí este título pasa a ser el h1. */}
              <h2 className="text-xl font-semibold text-fg max-lg:hidden">{title}</h2>
              <h1 className="text-xl font-semibold text-fg lg:hidden">{title}</h1>
              <p className="mt-1 text-sm text-muted">{description}</p>

              {children}

              <p className="mt-10 text-center text-xs text-muted lg:hidden">Desarrollado por Federico Arredondo, 2026</p>
            </div>
          </BorderGlow>
        </LiquidGlass>
      </main>
    </div>
  )
}

export default AuthLayout
