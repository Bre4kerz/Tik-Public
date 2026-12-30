/*
  Displacement map for a rounded-rectangle glass lens.

  Each pixel stores how far the backdrop is sampled from, for feDisplacementMap:
  red = x offset, blue = y offset, 128 = no offset. Only a band along the edge
  (the bezel) bends the backdrop, like the rim of a thick glass pane; the center
  stays neutral so the content behind the text is not distorted.
*/

export type LensOptions = {
  width: number
  height: number
  radius: number
  /** Width of the refracting band along the edge, in px. */
  bezel: number
}

/** Signed distance to a rounded rectangle centered at the origin (negative inside). */
function roundedRectDistance(x: number, y: number, halfWidth: number, halfHeight: number, radius: number) {
  const qx = Math.abs(x) - halfWidth + radius
  const qy = Math.abs(y) - halfHeight + radius
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - radius
}

/**
 * RGBA pixels of the lens map. Offsets are normalized to [-1, 1] and scaled by
 * the filter's `scale`, so the strongest bend equals `scale / 2` px.
 */
export function lensDisplacementPixels({ width, height, radius, bezel }: LensOptions): Uint8ClampedArray<ArrayBuffer> {
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  const r = Math.min(radius, w / 2, h / 2)
  const band = Math.max(1, Math.min(bezel, w / 2, h / 2))
  const halfWidth = w / 2
  const halfHeight = h / 2
  // Neutral everywhere, then only the strip along the edge is computed, so the cost
  // follows the perimeter (tall open sections stay cheap). The strip is as wide as the
  // larger of bezel and radius, which covers the bezel around rounded corners too.
  const pixels = new Uint8ClampedArray(w * h * 4).fill(128)
  for (let index = 3; index < pixels.length; index += 4) pixels[index] = 255
  const margin = Math.ceil(Math.max(band, r)) + 1

  for (let py = 0; py < h; py++) {
    const edgeRow = py < margin || py >= h - margin
    for (let px = 0; px < w; px++) {
      if (!edgeRow && px === margin && w - margin > margin) px = w - margin
      const x = px + 0.5 - halfWidth
      const y = py + 0.5 - halfHeight
      const inside = -roundedRectDistance(x, y, halfWidth, halfHeight, r)
      let dx = 0
      let dy = 0
      if (inside > 0 && inside < band) {
        // Outward normal from the distance field's gradient.
        const nx = roundedRectDistance(x + 0.5, y, halfWidth, halfHeight, r) - roundedRectDistance(x - 0.5, y, halfWidth, halfHeight, r)
        const ny = roundedRectDistance(x, y + 0.5, halfWidth, halfHeight, r) - roundedRectDistance(x, y - 0.5, halfWidth, halfHeight, r)
        const length = Math.hypot(nx, ny) || 1
        // Strongest at the rim, easing to zero where the bezel meets the flat center.
        const t = 1 - inside / band
        const strength = t * t
        dx = (nx / length) * strength
        dy = (ny / length) * strength
      }
      const index = (py * w + px) * 4
      pixels[index] = 128 + dx * 127
      pixels[index + 1] = 128
      pixels[index + 2] = 128 + dy * 127
      pixels[index + 3] = 255
    }
  }
  return pixels
}

/** PNG data URL of the lens map, for an SVG feImage. */
export function lensDisplacementMap(options: LensOptions): string {
  const w = Math.max(1, Math.round(options.width))
  const h = Math.max(1, Math.round(options.height))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const context = canvas.getContext('2d')
  if (!context) return ''
  context.putImageData(new ImageData(lensDisplacementPixels(options), w, h), 0, 0)
  return canvas.toDataURL('image/png')
}
