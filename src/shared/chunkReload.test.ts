import { describe, expect, it } from 'vitest'
import { isChunkLoadError } from './chunkReload'

describe('isChunkLoadError', () => {
  it('reconoce los errores de archivo de versión vieja', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://tik.example.com/assets/MyTicketsPage-abc.js'))).toBe(true)
    expect(isChunkLoadError(new TypeError("'text/html' is not a valid JavaScript MIME type."))).toBe(true)
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true)
  })
  it('no confunde otros errores', () => {
    expect(isChunkLoadError(new Error('No fue posible cargar los tickets'))).toBe(false)
  })
})
