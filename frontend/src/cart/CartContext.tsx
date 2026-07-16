import { createContext, useContext, useEffect, useMemo, useRef, useState, ReactNode } from 'react'
import { useAuth } from '../auth/AuthContext'

export type CartItem = {
  partNo: string
  name: string
  description?: string
  supplier: string
  unitPrice: number
  quantity: number
  selected: boolean
  // Optional metadata so the cart can render an image and open the same
  // ComponentDetailModal that the search results use.
  imageUrl?: string
  manufacturer?: string
  category?: string
  datasheetUrl?: string
  productUrl?: string
  /** Manufacturer part number, when distinct from the supplier `partNo`. */
  mpn?: string
}

type CartContextValue = {
  items: CartItem[]
  count: number
  setItems: (items: CartItem[]) => void
  updateItem: (partNo: string, patch: Partial<CartItem>) => void
  addItem: (part: Omit<CartItem, 'quantity' | 'selected'> & { quantity?: number }) => void
  removeItem: (partNo: string) => void
  updateQty: (partNo: string, quantity: number) => void
  clearCart: () => void
}

/**
 * Cart storage is scoped per user: each account keeps its items under
 * `cirqet_cart_items_<userId>`. That gives us all the behavior the product
 * needs for free:
 *   - Sign out, sign back in as the same user → same key → cart preserved.
 *   - Sign out, sign in as a different account → different key → that
 *     account's own cart (or empty if it has none yet).
 *   - Brand-new account on any path (password signup, OAuth signup) → new
 *     user id → no prior key → empty cart, no special-case wipe needed.
 *
 * The pre-per-user code path used a single global key (`cirqet_cart_items`),
 * which is what caused the cross-account bleed. We clear that legacy key
 * once on mount so it doesn't sit in localStorage forever.
 */
const CART_KEY_PREFIX = 'cirqet_cart_items_'
const LEGACY_CART_KEY = 'cirqet_cart_items'

export const CART_STORAGE_KEY_PREFIX = CART_KEY_PREFIX

function cartKeyFor(userId: number | string | null | undefined): string | null {
  if (userId === null || userId === undefined || userId === '') return null
  return `${CART_KEY_PREFIX}${userId}`
}

function readCartFor(key: string | null): CartItem[] {
  if (!key) return []
  try {
    const raw = localStorage.getItem(key)
    if (raw == null) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as CartItem[]) : []
  } catch {
    return []
  }
}

const CartContext = createContext<CartContextValue | null>(null)

export function CartProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const storageKey = cartKeyFor(user?.id ?? null)

  const [items, setItems] = useState<CartItem[]>(() => readCartFor(storageKey))

  // One-time cleanup of the pre-per-user cart slot. It was global ("whoever
  // last touched the cart on this browser") and is the source of the
  // cross-account bleed we're fixing here. Remove it so it doesn't sit
  // around forever.
  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_CART_KEY)
    } catch {
      /* noop */
    }
  }, [])

  // When the active user changes — sign-in, sign-out, switching accounts on
  // the same browser — load that user's cart from their slot. We track the
  // previous key in a ref so the effect only fires on actual identity
  // changes, not every render.
  const previousKeyRef = useRef<string | null>(storageKey)
  useEffect(() => {
    if (storageKey === previousKeyRef.current) return
    previousKeyRef.current = storageKey
    setItems(readCartFor(storageKey))
  }, [storageKey])

  // Persist on change. Skip if there's no key (no user) — we have nowhere
  // safe to write, and we don't want to clobber another account's cart.
  useEffect(() => {
    if (!storageKey) return
    try {
      localStorage.setItem(storageKey, JSON.stringify(items))
    } catch {
      /* ignore */
    }
  }, [items, storageKey])

  const updateItem: CartContextValue['updateItem'] = (partNo, patch) => {
    setItems((prev) => prev.map((it) => (it.partNo === partNo ? { ...it, ...patch } : it)))
  }

  const updateQty: CartContextValue['updateQty'] = (partNo, quantity) => {
    const safe = Number.isFinite(quantity) && quantity > 0 ? Math.floor(quantity) : 1
    setItems((prev) => prev.map((it) => (it.partNo === partNo ? { ...it, quantity: safe } : it)))
  }

  const addItem: CartContextValue['addItem'] = (part) => {
    const qty = part.quantity ?? 1
    setItems((prev) => {
      const existing = prev.find((it) => it.partNo === part.partNo)
      if (existing) {
        return prev.map((it) =>
          it.partNo === part.partNo ? { ...it, quantity: it.quantity + qty } : it,
        )
      }
      return [
        ...prev,
        {
          partNo: part.partNo,
          name: part.name,
          description: part.description,
          supplier: part.supplier,
          unitPrice: part.unitPrice,
          quantity: qty,
          selected: true,
          imageUrl: part.imageUrl,
          manufacturer: part.manufacturer,
          category: part.category,
          datasheetUrl: part.datasheetUrl,
          productUrl: part.productUrl,
          mpn: part.mpn,
        },
      ]
    })
  }

  const removeItem: CartContextValue['removeItem'] = (partNo) => {
    setItems((prev) => prev.filter((it) => it.partNo !== partNo))
  }

  const clearCart: CartContextValue['clearCart'] = () => {
    setItems([])
  }

  const count = useMemo(() => items.length, [items])

  const value: CartContextValue = {
    items,
    count,
    setItems,
    updateItem,
    addItem,
    removeItem,
    updateQty,
    clearCart,
  }

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>
}

export function useCart() {
  const ctx = useContext(CartContext)
  if (!ctx) throw new Error('useCart must be used within CartProvider')
  return ctx
}
