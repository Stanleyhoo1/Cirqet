import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import type { ReactNode } from 'react'

// Control the authenticated user that CartProvider keys its storage on.
const authState: { user: { id: number | null } | null } = { user: { id: 1 } }
vi.mock('../auth/AuthContext', () => ({
  useAuth: () => authState,
}))

import { CartProvider, useCart, CART_STORAGE_KEY_PREFIX } from './CartContext'

const wrapper = ({ children }: { children: ReactNode }) => <CartProvider>{children}</CartProvider>

const samplePart = {
  partNo: 'PN1',
  name: 'Resistor 10k',
  supplier: 'digikey',
  unitPrice: 0.1,
}

beforeEach(() => {
  localStorage.clear()
  authState.user = { id: 1 }
})

describe('CartContext', () => {
  it('adds an item and exposes count', () => {
    const { result } = renderHook(() => useCart(), { wrapper })
    act(() => result.current.addItem(samplePart))
    expect(result.current.count).toBe(1)
    expect(result.current.items[0].quantity).toBe(1)
    expect(result.current.items[0].selected).toBe(true)
  })

  it('increments quantity when adding the same partNo', () => {
    const { result } = renderHook(() => useCart(), { wrapper })
    act(() => result.current.addItem(samplePart))
    act(() => result.current.addItem({ ...samplePart, quantity: 2 }))
    expect(result.current.count).toBe(1)
    expect(result.current.items[0].quantity).toBe(3)
  })

  it('clamps invalid quantities to 1', () => {
    const { result } = renderHook(() => useCart(), { wrapper })
    act(() => result.current.addItem(samplePart))
    act(() => result.current.updateQty('PN1', -5))
    expect(result.current.items[0].quantity).toBe(1)
  })

  it('removes and clears items', () => {
    const { result } = renderHook(() => useCart(), { wrapper })
    act(() => result.current.addItem(samplePart))
    act(() => result.current.removeItem('PN1'))
    expect(result.current.count).toBe(0)
    act(() => result.current.addItem(samplePart))
    act(() => result.current.clearCart())
    expect(result.current.count).toBe(0)
  })

  it('persists to a per-user localStorage key', () => {
    const { result } = renderHook(() => useCart(), { wrapper })
    act(() => result.current.addItem(samplePart))
    const raw = localStorage.getItem(`${CART_STORAGE_KEY_PREFIX}1`)
    expect(raw).toBeTruthy()
    expect(JSON.parse(raw!)[0].partNo).toBe('PN1')
  })

  it('isolates carts across accounts', () => {
    // User 1 fills a cart.
    const first = renderHook(() => useCart(), { wrapper })
    act(() => first.result.current.addItem(samplePart))
    // Switch to user 2 → their slot is empty.
    authState.user = { id: 2 }
    const second = renderHook(() => useCart(), { wrapper })
    expect(second.result.current.count).toBe(0)
  })

  it('rehydrates a returning user from their stored slot', () => {
    localStorage.setItem(
      `${CART_STORAGE_KEY_PREFIX}7`,
      JSON.stringify([{ ...samplePart, quantity: 4, selected: true }]),
    )
    authState.user = { id: 7 }
    const { result } = renderHook(() => useCart(), { wrapper })
    expect(result.current.count).toBe(1)
    expect(result.current.items[0].quantity).toBe(4)
  })
})
