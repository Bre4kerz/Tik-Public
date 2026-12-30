import { describe, expect, it } from 'vitest'
import { entryScript } from './useReloadOnNewVersion'

describe('entryScript', () => {
  it('toma el script principal del index.html de producción', () => {
    const html = '<head><script type="module" crossorigin src="/assets/index-AbC123.js"></script><link rel="stylesheet" href="/assets/index-x.css"></head>'
    expect(entryScript(html)).toBe('/assets/index-AbC123.js')
  })
  it('sin script de assets (servidor de desarrollo) no regresa nada', () => {
    expect(entryScript('<script type="module" src="/src/main.tsx"></script>')).toBeNull()
  })
})
