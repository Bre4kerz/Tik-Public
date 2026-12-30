import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// jsdom no trae matchMedia ni ResizeObserver; el shell y el vidrio los usan.
if (!window.matchMedia) {
  window.matchMedia = (query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  }) as MediaQueryList
}
const testGlobal = globalThis as { ResizeObserver?: typeof ResizeObserver }
if (!testGlobal.ResizeObserver) {
  testGlobal.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
}

// Cada prueba arranca con el DOM vacío.
afterEach(() => cleanup())
