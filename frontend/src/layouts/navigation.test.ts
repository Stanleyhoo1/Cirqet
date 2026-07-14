import { describe, it, expect } from 'vitest'
import { titleForPath, ROUTE_TITLES } from './navigation'

describe('titleForPath', () => {
  it('returns the exact title for a known route', () => {
    expect(titleForPath('/app/cart')).toBe('Shopping Cart')
    expect(titleForPath('/app/checkout/success')).toBe('Order placed')
  })

  it('falls back to the longest matching prefix', () => {
    // '/app/checkout/success' is exact; a deeper unknown path under checkout
    // should resolve to the checkout title via prefix match.
    expect(titleForPath('/app/checkout/payment')).toBe(ROUTE_TITLES['/app/checkout'])
  })

  it('returns the brand default for an unrelated path', () => {
    expect(titleForPath('/totally/unknown')).toBe('CirqetAI')
  })

  it('prefers the more specific prefix when several match', () => {
    // Both '/app/checkout' and '/app/checkout/success' are prefixes of the
    // exact success path; the exact entry wins.
    expect(titleForPath('/app/checkout/success')).toBe('Order placed')
  })
})
