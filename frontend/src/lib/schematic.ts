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

export const SCHEMATIC_ERROR_MESSAGE =
  'Could not generate the schematic right now. Please try again.'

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
    let detail = SCHEMATIC_ERROR_MESSAGE
    try {
      const body = await res.json()
      if (res.status < 500 && typeof body?.detail === 'string') detail = body.detail
    } catch {
      /* ignore */
    }
    throw new Error(detail)
  }

  return res.json() as Promise<SchematicResult>
}

/**
 * Generate (and persist) the schematic for a saved build session. The backend
 * derives the BOM + description from the session's latest find_parts turn and
 * caches the resulting netlist on the session, so a reload reads it back via
 * getSession. Calling again regenerates (overwrites) it.
 */
export async function generateSessionSchematic(sessionId: number): Promise<SchematicResult> {
  const res = await fetch(`/api/chat/sessions/${sessionId}/schematic`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
  })

  if (!res.ok) {
    let detail = SCHEMATIC_ERROR_MESSAGE
    try {
      const body = await res.json()
      if (res.status < 500 && typeof body?.detail === 'string') detail = body.detail
    } catch {
      /* ignore */
    }
    throw new Error(detail)
  }

  return res.json() as Promise<SchematicResult>
}
