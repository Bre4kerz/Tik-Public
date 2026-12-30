// Fondo de la página, igual que DS: dos mazos de cables que el vidrio esmerilado desenfoca.
// Fijo y sin animación, se pinta una sola vez; los colores salen de --band-* en index.css.

/** Un cable por cada distancia al centro del mazo; los de `lit` usan la banda de acento. */
const bundle = (count: number, lit: number[], path: (offset: number) => string) =>
  Array.from({ length: count }, (_, i) => ({
    d: path((i - (count - 1) / 2) * 24),
    band: lit.includes(i) ? 3 : i % 3 ? 2 : 1,
  }))

// El radio cambia con la distancia al centro, así la separación es pareja en las curvas.
const CABLES = [
  ...bundle(8, [3], o => `M${1170 - o} -60V420A${190 - o} ${190 - o} 0 0 1 980 ${610 - o}H-60`),
  ...bundle(10, [3, 4, 7], o => `M-60 ${75 + o}H530A${190 - o} ${190 - o} 0 0 1 ${720 - o} 265V620A${190 + o} ${190 + o} 0 0 0 910 ${810 + o}H1450`),
]

export default function GlassBackdrop() {
  return (
    <div className="glass-backdrop" aria-hidden="true">
      <svg viewBox="0 0 1360 960" preserveAspectRatio="xMidYMid slice" width="100%" height="100%" fill="none" strokeWidth="17">
        {CABLES.map(({ d, band }) => <path key={d} d={d} stroke={`rgb(var(--band-${band}))`} />)}
      </svg>
    </div>
  )
}
