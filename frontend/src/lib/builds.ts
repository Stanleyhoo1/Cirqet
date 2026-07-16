/**
 * Client for server-side saved builds (+ BOM CSV export). All endpoints are
 * gated by the regular auth cookie, so every request sends credentials.
 *
 * A saved build is a normalized snapshot: `bomItemsFromBuild` maps a
 * sourcing run into the flat BomItem[] the server stores and renders CSV
 * from. It accepts the minimal slot shape both flows share, so the v1
 * find-parts run (ComponentBuild[]) and the v2 agent BOM (BomAgentSlot[])
 * feed the same snapshot.
 */
import type { PartOption } from './findPartsStore'

export interface BomSourceSlot {
  component_type: string
  role?: string | null
  quantity: number
  selected: PartOption | null
}

export interface BomItem {
  component_type?: string | null
  role?: string | null
  quantity: number
  mpn?: string | null
  manufacturer?: string | null
  supplier?: string | null
  unit_price?: number | null
  currency?: string | null
  datasheet_url?: string | null
  product_url?: string | null
}

export interface SavedBuild {
  id: number
  /** Opaque URL-safe identifier — what ?build= links carry. */
  public_id: string
  name: string
  bom_items: BomItem[]
  schematic: Record<string, unknown> | null
  source_session_id: number | null
  created_at: string
  updated_at: string
}

export interface SavedBuildSummary {
  id: number
  /** Opaque URL-safe identifier — what ?build= links carry. */
  public_id: string
  name: string
  item_count: number
  has_schematic: boolean
  created_at: string
  updated_at: string
}

export interface CreateBuildInput {
  name: string
  bom_items: BomItem[]
  schematic?: Record<string, unknown> | null
  source_session_id?: number | null
}

async function jsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let msg = `Request failed (${res.status})`
    try {
      const body = await res.json()
      if (typeof body?.detail === 'string') msg = body.detail
    } catch {
      /* non-JSON — keep generic message */
    }
    throw new Error(msg)
  }
  return (await res.json()) as T
}

/** Map a sourcing run into normalized BOM line items. Slots with no
 *  selected part are dropped (nothing to source). */
export function bomItemsFromBuild(build: BomSourceSlot[]): BomItem[] {
  const items: BomItem[] = []
  for (const slot of build) {
    const p = slot.selected
    if (!p) continue
    items.push({
      component_type: slot.component_type ?? null,
      role: slot.role ?? null,
      quantity: slot.quantity ?? 1,
      mpn: p.manufacturer_part_number || p.supplier_part_number || null,
      manufacturer: p.manufacturer ?? null,
      supplier: p.provider ?? null,
      unit_price: p.unit_price ?? null,
      currency: p.price_currency ?? null,
      datasheet_url: p.datasheet_url ?? null,
      product_url: p.product_url ?? null,
    })
  }
  return items
}

export async function createBuild(input: CreateBuildInput): Promise<SavedBuild> {
  const res = await fetch('/api/builds', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  return jsonOrThrow<SavedBuild>(res)
}

export async function listBuilds(): Promise<SavedBuildSummary[]> {
  const res = await fetch('/api/builds', { credentials: 'include' })
  const body = await jsonOrThrow<{ builds: SavedBuildSummary[] }>(res)
  return body.builds
}

export async function getBuild(ref: number | string): Promise<SavedBuild> {
  // The backend resolves either the opaque public_id (from a URL) or the
  // numeric id (internal state / legacy links).
  const res = await fetch(`/api/builds/${encodeURIComponent(ref)}`, { credentials: 'include' })
  return jsonOrThrow<SavedBuild>(res)
}

export async function updateBuild(
  id: number,
  patch: Partial<CreateBuildInput>,
): Promise<SavedBuild> {
  const res = await fetch(`/api/builds/${id}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })
  return jsonOrThrow<SavedBuild>(res)
}

export async function deleteBuild(id: number): Promise<void> {
  const res = await fetch(`/api/builds/${id}`, {
    method: 'DELETE',
    credentials: 'include',
  })
  if (!res.ok && res.status !== 204) {
    throw new Error(`Delete failed (${res.status})`)
  }
}

/** Fetch the CSV (auth cookie attached) and trigger a browser download. */
export async function downloadBuildCsv(id: number, fallbackName = 'build'): Promise<void> {
  const res = await fetch(`/api/builds/${id}/export.csv`, { credentials: 'include' })
  if (!res.ok) throw new Error(`Download failed (${res.status})`)

  const cd = res.headers.get('Content-Disposition') || ''
  const match = /filename="?([^"]+)"?/.exec(cd)
  const filename = match?.[1] || `cirqet_bom_${fallbackName}.csv`

  const blob = await res.blob()
  const objectUrl = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = objectUrl
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(objectUrl)
}
