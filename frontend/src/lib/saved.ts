import { useCallback, useEffect, useState } from 'react'

export type StockLevel = 'in_stock' | 'low' | 'out' | 'unknown'

export interface SavedPart {
  partNo: string
  name: string
  description?: string
  supplier: string
  unitPrice: number | null
  stock?: StockLevel
  category?: string
  imageUrl?: string
  productUrl?: string
  savedAt: number
}

const KEY = 'cirqet_saved_parts'

function readSaved(): SavedPart[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    // Back-compat: previous version stored bare partNo strings.
    return parsed
      .map((p) => {
        if (typeof p === 'string') {
          return {
            partNo: p,
            name: p,
            supplier: '-',
            unitPrice: null,
            savedAt: Date.now(),
          } as SavedPart
        }
        return p as SavedPart
      })
      .filter((p) => p && typeof p.partNo === 'string')
  } catch {
    return []
  }
}

export function useSaved() {
  const [saved, setSaved] = useState<SavedPart[]>(readSaved)

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(saved))
    } catch {
      /* ignore */
    }
  }, [saved])

  const isSaved = useCallback((partNo: string) => saved.some((p) => p.partNo === partNo), [saved])

  const remove = useCallback((partNo: string) => {
    setSaved((prev) => prev.filter((p) => p.partNo !== partNo))
  }, [])

  /** Toggle bookmark — pass a full SavedPart when adding; partNo is enough when removing. */
  const toggle = useCallback((part: SavedPart) => {
    setSaved((prev) => {
      const exists = prev.some((p) => p.partNo === part.partNo)
      if (exists) return prev.filter((p) => p.partNo !== part.partNo)
      return [...prev, { ...part, savedAt: part.savedAt ?? Date.now() }]
    })
  }, [])

  return { saved, isSaved, toggle, remove }
}
