import { describe, it, expect, vi, afterEach } from 'vitest'
import { getStoredTheme, effectiveTheme, applyTheme } from './settings'

afterEach(() => {
  vi.restoreAllMocks()
  document.documentElement.removeAttribute('data-theme')
})

describe('effectiveTheme', () => {
  it('returns explicit prefs unchanged', () => {
    expect(effectiveTheme('dark')).toBe('dark')
    expect(effectiveTheme('light')).toBe('light')
  })

  it('resolves auto via matchMedia (light)', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList)
    expect(effectiveTheme('auto')).toBe('light')
  })

  it('resolves auto via matchMedia (dark)', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList)
    expect(effectiveTheme('auto')).toBe('dark')
  })
})

describe('getStoredTheme', () => {
  it('returns auto when nothing stored', () => {
    localStorage.clear()
    expect(getStoredTheme()).toBe('auto')
  })

  it('returns a valid stored value', () => {
    localStorage.setItem('cirqet_theme', 'light')
    expect(getStoredTheme()).toBe('light')
  })

  it('ignores an invalid stored value', () => {
    localStorage.setItem('cirqet_theme', 'neon')
    expect(getStoredTheme()).toBe('auto')
  })
})

describe('applyTheme', () => {
  it('writes the resolved theme onto the documentElement dataset', () => {
    applyTheme('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })
})
