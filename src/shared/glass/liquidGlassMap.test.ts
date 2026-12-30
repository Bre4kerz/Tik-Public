import { describe, expect, it } from 'vitest'
import { lensDisplacementPixels } from './liquidGlassMap'

const pixelAt = (pixels: Uint8ClampedArray, width: number, x: number, y: number) => {
  const index = (y * width + x) * 4
  return { r: pixels[index], g: pixels[index + 1], b: pixels[index + 2], a: pixels[index + 3] }
}

describe('lens displacement map', () => {
  const width = 200
  const height = 80
  const pixels = lensDisplacementPixels({ width, height, radius: 10, bezel: 14 })

  it('leaves the center of the pane undistorted', () => {
    expect(pixels.length).toBe(width * height * 4)
    expect(pixelAt(pixels, width, 100, 40)).toEqual({ r: 128, g: 128, b: 128, a: 255 })
    expect(pixelAt(pixels, width, 30, 40)).toEqual({ r: 128, g: 128, b: 128, a: 255 })
  })

  it('bends along the outward normal near each edge', () => {
    expect(pixelAt(pixels, width, 1, 40).r).toBeLessThan(128) // left edge points left
    expect(pixelAt(pixels, width, 198, 40).r).toBeGreaterThan(128) // right edge points right
    expect(pixelAt(pixels, width, 100, 1).b).toBeLessThan(128) // top edge points up
    expect(pixelAt(pixels, width, 100, 78).b).toBeGreaterThan(128) // bottom edge points down
    expect(pixelAt(pixels, width, 1, 40).b).toBe(128)
  })

  it('builds maps for tall open sections quickly and keeps their center neutral', () => {
    const tallWidth = 1200
    const tallHeight = 2400
    const start = performance.now()
    const tall = lensDisplacementPixels({ width: tallWidth, height: tallHeight, radius: 10, bezel: 16 })
    expect(performance.now() - start).toBeLessThan(250)
    expect(pixelAt(tall, tallWidth, 600, 1200)).toEqual({ r: 128, g: 128, b: 128, a: 255 })
    expect(pixelAt(tall, tallWidth, 1199, 1200).r).toBeGreaterThan(128)
    // Inside the rounded corner's bezel, past the straight strip
    expect(pixelAt(tall, tallWidth, 4, 4)).not.toEqual({ r: 128, g: 128, b: 128, a: 255 })
  })

  it('is strongest at the rim and fades across the bezel', () => {
    const rim = 128 - pixelAt(pixels, width, 0, 40).r
    const inner = 128 - pixelAt(pixels, width, 10, 40).r
    expect(rim).toBeGreaterThan(inner)
    expect(inner).toBeGreaterThan(0)
  })
})
