import '@testing-library/jest-dom/vitest'
import { afterEach, vi } from 'vitest'
import { cleanup } from '@testing-library/react'

// Some Node versions (>=22) expose an experimental global `localStorage` that
// shadows jsdom's functional window.localStorage. Force the global to jsdom's
// so bare `localStorage` calls in tests work across Node versions.
if (typeof window !== 'undefined' && window.localStorage) {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: window.localStorage,
  })
}

// Unmount React trees between tests so DOM state doesn't leak.
afterEach(() => {
  cleanup()
  localStorage.clear()
})

// jsdom has no matchMedia — provide a minimal, controllable stub. Individual
// tests can override the `matches` return value via vi.spyOn if needed.
if (!window.matchMedia) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia
}
