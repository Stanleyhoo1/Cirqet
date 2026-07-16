import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Card, EmptyState, PageHeader, Skeleton } from '../components/ui'
import { useDocumentMeta } from '../lib/useDocumentMeta'
import { deleteBuild, downloadBuildCsv, listBuilds, type SavedBuildSummary } from '../lib/builds'

/**
 * /builds — list of the user's server-side saved build snapshots. Each row
 * can be opened back in the Builder (hydrated via ?build=<id>), exported as a
 * BOM CSV, or deleted.
 */
export default function SavedBuilds() {
  useDocumentMeta('Saved Builds', 'Your saved BOMs and schematics, retrievable from any device.')
  const navigate = useNavigate()

  const [builds, setBuilds] = useState<SavedBuildSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)

  const refresh = useCallback(async () => {
    setError(null)
    try {
      setBuilds(await listBuilds())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load saved builds.')
      setBuilds([])
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const handleDelete = async (id: number) => {
    setBusyId(id)
    try {
      await deleteBuild(id)
      setBuilds((prev) => (prev ? prev.filter((b) => b.id !== id) : prev))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete build.')
    } finally {
      setBusyId(null)
    }
  }

  const handleDownload = async (b: SavedBuildSummary) => {
    setBusyId(b.id)
    try {
      await downloadBuildCsv(b.id, b.name)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not export CSV.')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="saved-builds-page">
      <PageHeader
        title="Saved Builds"
        subtitle="BOMs and schematics you've saved. They persist across devices and reloads."
      />

      {error ? (
        <div className="builder-error" role="alert">
          {error}
        </div>
      ) : null}

      {builds === null ? (
        <div style={{ display: 'grid', gap: 12 }}>
          <Skeleton style={{ height: 64 }} />
          <Skeleton style={{ height: 64 }} />
        </div>
      ) : builds.length === 0 ? (
        <EmptyState
          title="No saved builds yet"
          message="Generate a parts list in the Project Builder, then press “Save build”."
        />
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          {builds.map((b, i) => (
            <Card
              key={b.id}
              className="reflow-item"
              style={{ '--reflow-i': Math.min(i, 8) } as CSSProperties}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {b.name}
                  </div>
                  <div style={{ fontSize: '0.82rem', opacity: 0.7 }}>
                    {b.item_count} part{b.item_count === 1 ? '' : 's'}
                    {b.has_schematic ? ' · schematic' : ''}
                    {' · updated '}
                    {new Date(b.updated_at).toLocaleDateString()}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => navigate(`/build?build=${encodeURIComponent(b.public_id)}`)}
                  >
                    Open
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busyId === b.id}
                    onClick={() => {
                      void handleDownload(b)
                    }}
                  >
                    Download CSV
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={busyId === b.id}
                    onClick={() => {
                      void handleDelete(b.id)
                    }}
                  >
                    Delete
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
