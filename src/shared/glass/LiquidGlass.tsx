/*
  Liquid glass surface: the backdrop bends along the edge like the rim of a thick
  glass pane, with a slight chromatic split, then is blurred and tinted.

  Technique: an SVG filter used inside `backdrop-filter: url(#id)`. A displacement
  map generated for the element's exact size (liquidGlassMap.ts) bends only the
  bezel band; three feDisplacementMap passes at slightly different strengths give
  the red/green/blue split. The chromatic-aberration chain and the rim highlight
  are adapted from liquid-glass-react@1.1.1 (https://github.com/rdev/liquid-glass-react),
  Copyright 2025 Max Rovensky, MIT License (see LICENSE-liquid-glass-react.txt).

  SVG filters in backdrop-filter only render in Chromium (Chrome, Edge, Brave).
  Other browsers get the frosted blur, and people who ask the OS for reduced
  transparency get a solid surface (see .liquid-glass__tint in index.css).
*/
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ElementType, type HTMLAttributes, type ReactNode } from 'react'
import { lensDisplacementMap } from './liquidGlassMap'

type LiquidGlassProps = Omit<HTMLAttributes<HTMLElement>, 'children' | 'className' | 'style'> & {
  children: ReactNode
  /**
   * Bend the backdrop at the edge; false keeps only the frosted blur and rim. Chromium re-runs
   * the lens on every animated frame at a cost that grows with area: fine for small surfaces
   * (indicators, the login card), too slow for full-width cards.
   */
  refract?: boolean
  /** Element to render, e.g. 'header' or 'section'. */
  as?: ElementType
  className?: string
  style?: CSSProperties
  /** Corner radius in px; match the rounding of the content. */
  cornerRadius?: number
  /** Width of the refracting band along the edge, in px. */
  bezel?: number
  /** Strongest bend at the rim, in px. */
  refraction?: number
  /** Extra bend of the green and blue passes relative to red (0 = no color split). */
  aberration?: number
  /** Blur right after the refraction, in px (React Bits' "displace"): smooths jagged color fringes. */
  softness?: number
  /** Backdrop blur in px. */
  blur?: number
}

// Feature check as in React Bits' GlassSurface: the browser must accept an SVG reference in
// backdrop-filter. Safari and Firefox parse it but do not render it, so they are excluded by name.
const supportsBackdropLens = () => {
  if (typeof navigator === 'undefined' || typeof document === 'undefined') return false
  const agent = navigator.userAgent
  if (/Firefox\//.test(agent) || (/Safari\//.test(agent) && !/Chrome\//.test(agent))) return false
  const probe = document.createElement('div')
  probe.style.backdropFilter = 'url(#probe)'
  return probe.style.backdropFilter !== ''
}

/*
  While the page scrolls the backdrop changes every frame, and Chromium re-runs every visible
  lens filter each time: one 1100x340 lens cost ~35 ms per frame, and a long client dropped to
  ~5 fps. So <html data-scrolling> is set during scroll and index.css drops the lens (keeping
  the frost) until scrolling stops; at rest the backdrop is still and the lens is not re-run.
  One shared listener for all lenses, removed when the last one unmounts.
*/
let scrollUsers = 0
let scrollTimer = 0
const onPageScroll = () => {
  const root = document.documentElement
  if (!('scrolling' in root.dataset)) root.dataset.scrolling = ''
  window.clearTimeout(scrollTimer)
  scrollTimer = window.setTimeout(() => { delete root.dataset.scrolling }, 140)
}

function trackPageScroll() {
  if (scrollUsers++ === 0) window.addEventListener('scroll', onPageScroll, { passive: true })
  return () => {
    if (--scrollUsers > 0) return
    window.removeEventListener('scroll', onPageScroll)
    window.clearTimeout(scrollTimer)
    delete document.documentElement.dataset.scrolling
  }
}

const prefersSolid = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-transparency: reduce)').matches === true

// Rim highlight from the original: a thin masked ring lit along a 135deg gradient.
// No mix-blend-mode here: blending inside the element cuts the backdrop off in Chromium.
const rimStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  pointerEvents: 'none',
  padding: '1.5px',
  WebkitMask: 'linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)',
  WebkitMaskComposite: 'xor',
  maskComposite: 'exclude',
  background: 'linear-gradient(135deg, rgb(255 255 255 / 0.55) 0%, rgb(255 255 255 / 0.08) 35%, rgb(255 255 255 / 0.04) 65%, rgb(255 255 255 / 0.4) 100%)',
}

function LensFilter({ id, width, height, map, refraction, aberration, softness }: {
  id: string
  width: number
  height: number
  map: string
  refraction: number
  aberration: number
  softness: number
}) {
  // feDisplacementMap moves by scale * (value - 0.5), so scale = 2x the bend. The map
  // stores the outward normal; in backdrop-filter this samples from inside the pane
  // (a negative scale reaches past the edge, where there is no backdrop).
  const scale = refraction * 2
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true" focusable="false">
      <filter id={id} x="0" y="0" width={width} height={height} filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
        <feImage href={map} x="0" y="0" width={width} height={height} preserveAspectRatio="none" result="MAP" />
        <feDisplacementMap in="SourceGraphic" in2="MAP" scale={scale} xChannelSelector="R" yChannelSelector="B" result="RED_DISPLACED" />
        <feColorMatrix in="RED_DISPLACED" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="RED" />
        <feDisplacementMap in="SourceGraphic" in2="MAP" scale={scale * (1 + aberration)} xChannelSelector="R" yChannelSelector="B" result="GREEN_DISPLACED" />
        <feColorMatrix in="GREEN_DISPLACED" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="GREEN" />
        <feDisplacementMap in="SourceGraphic" in2="MAP" scale={scale * (1 + aberration * 2)} xChannelSelector="R" yChannelSelector="B" result="BLUE_DISPLACED" />
        <feColorMatrix in="BLUE_DISPLACED" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="BLUE" />
        <feBlend in="GREEN" in2="BLUE" mode="screen" result="GREEN_BLUE" />
        <feBlend in="RED" in2="GREEN_BLUE" mode="screen" result="LENS" />
        <feGaussianBlur in="LENS" stdDeviation={softness} />
      </filter>
    </svg>
  )
}

export default function LiquidGlass({
  children,
  as: Tag = 'div',
  className = '',
  style,
  cornerRadius = 10,
  bezel = 14,
  refraction = 10,
  aberration = 0.12,
  softness = 0.4,
  blur = 3,
  refract = true,
  ...rest
}: LiquidGlassProps) {
  const filterId = `lg-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const ref = useRef<HTMLElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [solid] = useState(prefersSolid)
  const [supported] = useState(() => !prefersSolid() && supportsBackdropLens())
  const refracts = supported && refract

  // The map is drawn in px for this exact size, so follow the element's size.
  useEffect(() => {
    const element = ref.current
    if (!element || !refracts) return
    let frame = 0
    const measure = () => {
      frame = 0
      setSize(previous =>
        previous.width === element.offsetWidth && previous.height === element.offsetHeight
          ? previous
          : { width: element.offsetWidth, height: element.offsetHeight })
    }
    measure()
    // Coalesce bursts (a section opening, rows loading) into one map per frame.
    const observer = new ResizeObserver(() => { if (!frame) frame = requestAnimationFrame(measure) })
    observer.observe(element)
    return () => { observer.disconnect(); if (frame) cancelAnimationFrame(frame) }
  }, [refracts])

  const map = useMemo(
    () => (refracts && size.width > 0 && size.height > 0
      ? lensDisplacementMap({ width: size.width, height: size.height, radius: cornerRadius, bezel })
      : ''),
    [refracts, size.width, size.height, cornerRadius, bezel],
  )

  useEffect(() => (refracts ? trackPageScroll() : undefined), [refracts])

  const frost = `blur(${blur}px) saturate(170%)`
  const radius = `${cornerRadius}px`
  // backdrop-filter itself is set in index.css from these variables, so the lens can be
  // paused for the whole page with one attribute while it scrolls.
  const glassVars = solid ? {} : { '--lg-frost': frost, ...(map ? { '--lg-lens': `url(#${filterId})` } : {}) }

  return (
    <Tag {...rest} ref={ref} className={`liquid-glass relative ${className}`} style={{ borderRadius: radius, ...style }}>
      {map && <LensFilter id={filterId} width={size.width} height={size.height} map={map} refraction={refraction} aberration={aberration} softness={softness} />}
      <span
        aria-hidden="true"
        className="liquid-glass__tint"
        style={{ position: 'absolute', inset: 0, borderRadius: radius, ...glassVars } as CSSProperties}
      />
      <span aria-hidden="true" style={{ ...rimStyle, borderRadius: radius }} />
      <div className="relative">{children}</div>
    </Tag>
  )
}
