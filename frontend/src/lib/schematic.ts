export interface SchematicPin {
  id: string
  label?: string
  type?: string
  side?: string
}

export interface SchematicNode {
  id: string
  label: string
  type: string
  pins: SchematicPin[]
}

export interface SchematicNet {
  id: string
  label: string
  type: string
  connections: string[]
}

export interface SchematicResult {
  nodes: SchematicNode[]
  nets: SchematicNet[]
  warnings: string[]
  validation_errors: string[]
}

/** Matches backend BomItem Pydantic model. */
interface BomItem {
  id: string
  mpn: string
  manufacturer: string
  role: string
  category: string
}

export async function callSchematic(
  projectDescription: string,
  bomItems: BomItem[],
): Promise<SchematicResult> {
  const res = await fetch('/api/schematic', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      project_description: projectDescription,
      bom_items: bomItems,
    }),
  })

  if (!res.ok) {
    let detail = `Schematic generation failed (${res.status})`
    try {
      const body = await res.json()
      if (typeof body?.detail === 'string') detail = body.detail
    } catch { /* ignore */ }
    throw new Error(detail)
  }

  return res.json() as Promise<SchematicResult>
}
