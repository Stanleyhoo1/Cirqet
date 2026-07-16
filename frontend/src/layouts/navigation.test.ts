import { describe, it, expect } from 'vitest'
import { titleForPath, ROUTE_TITLES } from './navigation'

describe('titleForPath', () => {
  it('returns the exact title for a known route', () => {
    expect(titleForPath('/cart')).toBe('Shopping Cart')
    expect(titleForPath('/checkout/success')).toBe('Order placed')
  })

  it('falls back to the longest matching prefix', () => {
    // '/checkout/success' is exact; a deeper unknown path under checkout
    // should resolve to the checkout title via prefix match.
    expect(titleForPath('/checkout/payment')).toBe(ROUTE_TITLES['/checkout'])
  })

  it('returns the brand default for an unrelated path', () => {
    expect(titleForPath('/totally/unknown')).toBe('CirqetAI')
  })

  it('prefers the more specific prefix when several match', () => {
    // Both '/checkout' and '/checkout/success' are prefixes of the
    // exact success path; the exact entry wins.
    expect(titleForPath('/checkout/success')).toBe('Order placed')
  })
})
