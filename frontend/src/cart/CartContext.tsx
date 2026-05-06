import { createContext, useContext, useEffect, useMemo, useState, ReactNode } from 'react'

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

const STORAGE_KEY = 'cirqet_cart_items'

const seedItems: CartItem[] = [
  { partNo: 'NRF52810-QFAA',     name: 'nRF52810 BLE SoC',        description: 'BLE 5 system-on-chip, 192 KB flash, QFN-48.',  supplier: 'Mouser',   unitPrice: 2.14, quantity: 1, selected: true },
  { partNo: 'SHT31-DIS-B',       name: 'SHT31 Temp/Humidity',     description: 'Digital temperature + humidity sensor, ±2% RH.', supplier: 'Digi-Key', unitPrice: 3.40, quantity: 1, selected: true },
  { partNo: 'BK-912',            name: 'CR2032 Coin Cell Holder', description: 'Through-hole CR2032 holder with retention tab.', supplier: 'LCSC',     unitPrice: 0.18, quantity: 1, selected: true },
  { partNo: 'MIC5504-1.8YM5',    name: 'LDO 1.8V Regulator',      description: '300 mA low-dropout linear regulator, SOT-23-5.', supplier: 'Mouser',   unitPrice: 0.57, quantity: 1, selected: true },
  { partNo: 'GRM155R71C104KA88', name: 'Decoupling Cap 100nF',    description: '100 nF X7R 16 V 0402 ceramic capacitor.',         supplier: 'Digi-Key', unitPrice: 0.08, quantity: 4, selected: true },
]

function readStoredItems(): CartItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw == null) return seedItems
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as CartItem[]) : []
  } catch {
    return []
  }
}

const CartContext = createContext<CartContextValue | null>(null)

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>(readStoredItems)

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items))
    } catch {
      /* ignore */
    }
  }, [items])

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
      return [...prev, {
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
      }]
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
