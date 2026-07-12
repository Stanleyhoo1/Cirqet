import { describe, it, expect } from 'vitest'
import { safeUrl } from './safeUrl'

describe('safeUrl', () => {
  it('passes through http and https URLs', () => {
    expect(safeUrl('http://example.com/x')).toBe('http://example.com/x')
    expect(safeUrl('https://example.com/y')).toBe('https://example.com/y')
  })

  it('drops javascript: and data: schemes', () => {
    expect(safeUrl('javascript:alert(1)')).toBeUndefined()
    expect(safeUrl('data:text/html,<script>')).toBeUndefined()
  })

  it('drops other non-web schemes', () => {
    expect(safeUrl('file:///etc/passwd')).toBeUndefined()
    expect(safeUrl('ftp://host/x')).toBeUndefined()
  })

  it('returns undefined for empty / nullish input', () => {
    expect(safeUrl('')).toBeUndefined()
    expect(safeUrl(null)).toBeUndefined()
    expect(safeUrl(undefined)).toBeUndefined()
  })

  it('resolves relative URLs against the page origin (http)', () => {
    // jsdom default origin is http://localhost — a relative path resolves to http(s).
    expect(safeUrl('/app/cart')).toBe('/app/cart')
  })
})
