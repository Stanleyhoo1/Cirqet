/**
 * /checkout — sourcing list, NOT a payment flow.
 *
 * The cart used to dump users into a fake credit-card form. We don't
 * actually take orders — every supplier listing is a third-party site
 * the user clicks through to. So this page just shows a printable list
 * of every selected component with a "Buy on <supplier> ↗" link, and
 * exports the same data as CSV / JSON / Markdown for paste into
 * spreadsheets, scripts, or Slack.
 *
 * The route stays `/checkout` so existing links (sidebar, cart CTA)
 * keep working without a redirect dance; only the page contents have
 * changed.
 */
import { useMemo, useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { useCart, type CartItem } from '../cart/CartContext'
import { EmptyState } from '../components/ui'
import { safeUrl } from '../lib/safeUrl'
import './checkout.css'

const fmt = (n: number) => `$${n.toFixed(2)}`

/* ------------------------------------------------------------------ */
/* Export helpers                                                      */
/* ------------------------------------------------------------------ */

function escapeCsv(v: string | number | null | undefined): string {
  if (v == null) return ''
  const s = String(v)
  // Wrap in quotes if the value contains a comma, quote, or newline,
  // and double up any embedded quotes — RFC 4180-ish.
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

function buildCsv(items: CartItem[]): string {
  const header = [
    'MPN',
    'Manufacturer',
    'Description',
    'Category',
    'Supplier',
    'Supplier Part #',
    'Unit Price (USD)',
    'Quantity',
    'Line Total (USD)',
    'Product URL',
    'Datasheet URL',
  ]
  const lines = [header.join(',')]
  for (const it of items) {
    const lineTotal = (it.unitPrice * it.quantity).toFixed(2)
    lines.push(
      [
        it.mpn ?? it.partNo,
        it.manufacturer ?? '',
        it.description ?? '',
        it.category ?? '',
        it.supplier,
        it.partNo,
        it.unitPrice.toFixed(4),
        it.quantity,
        lineTotal,
        it.productUrl ?? '',
        it.datasheetUrl ?? '',
      ]
        .map(escapeCsv)
        .join(','),
    )
  }
  return lines.join('\n') + '\n'
}

function buildJson(items: CartItem[]): string {
  return JSON.stringify(
    {
      generated_at: new Date().toISOString(),
      currency: 'USD',
      items: items.map((it) => ({
        mpn: it.mpn ?? it.partNo,
        manufacturer: it.manufacturer ?? null,
        description: it.description ?? null,
        category: it.category ?? null,
        supplier: it.supplier,
        supplier_part_number: it.partNo,
        unit_price: it.unitPrice,
        quantity: it.quantity,
        line_total: Number((it.unitPrice * it.quantity).toFixed(4)),
        product_url: it.productUrl ?? null,
        datasheet_url: it.datasheetUrl ?? null,
      })),
    },
    null,
    2,
  )
}

function buildMarkdown(items: CartItem[]): string {
  // Pipe-table that renders cleanly on GitHub, in Slack with the markdown
  // preview, and pastes legibly into emails.
  const header =
    '| MPN | Manufacturer | Supplier | Supplier P/N | Qty | Unit | Line | Link |\n' +
    '| --- | --- | --- | --- | ---:| ---:| ---:| --- |'
  const rows = items.map((it) => {
    const url = safeUrl(it.productUrl)
    const link = url ? `[Buy ↗](${url.replace(/[()]/g, encodeURIComponent)})` : '-'
    return [
      it.mpn ?? it.partNo,
      it.manufacturer ?? '',
      it.supplier,
      it.partNo,
      String(it.quantity),
      fmt(it.unitPrice),
      fmt(it.unitPrice * it.quantity),
      link,
    ]
      .map((c) => c.replace(/\|/g, '\\|'))
      .join(' | ')
  })
  return [header, ...rows.map((r) => `| ${r} |`)].join('\n') + '\n'
}

/** Common file-download path. Works for any text-blob format. */
function triggerDownload(content: string, mime: string, filename: string): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export default function Checkout() {
  const { items } = useCart()

  const selectedItems = useMemo<CartItem[]>(() => items.filter((it) => it.selected), [items])

  const subtotal = useMemo(
    () => selectedItems.reduce((s, it) => s + it.unitPrice * it.quantity, 0),
    [selectedItems],
  )
  const totalQty = useMemo(
    () => selectedItems.reduce((n, it) => n + it.quantity, 0),
    [selectedItems],
  )

  const [copied, setCopied] = useState<string | null>(null)
  const flashCopied = (label: string) => {
    setCopied(label)
    window.setTimeout(() => setCopied((c) => (c === label ? null : c)), 1800)
  }

  const today = new Date().toISOString().slice(0, 10)
  const baseName = `cirqet-bom-${today}`

  const exportCsv = () => triggerDownload(buildCsv(selectedItems), 'text/csv', `${baseName}.csv`)
  const exportJson = () =>
    triggerDownload(buildJson(selectedItems), 'application/json', `${baseName}.json`)
  const exportMarkdown = () =>
    triggerDownload(buildMarkdown(selectedItems), 'text/markdown', `${baseName}.md`)

  const copyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(buildMarkdown(selectedItems))
      flashCopied('md')
    } catch {
      // Clipboard API needs HTTPS / a permission; fall back to download.
      exportMarkdown()
    }
  }

  if (selectedItems.length === 0) {
    return (
      <div className="checkout-page-shell">
        <EmptyState
          title="Nothing selected"
          message="Pick at least one item in your cart to see the sourcing list."
        />
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 18 }}>
          <Link to="/cart" className="ui-btn ui-btn--ghost ui-btn--md">
            Back to cart
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="checkout-page-shell">
      <header className="sourcing-head">
        <div>
          <h1 className="sourcing-title">Your sourcing list</h1>
          <p className="sourcing-sub">
            We're not actually placing orders for you. Each supplier link below opens the part on
            its source site, where you complete the purchase. Export the list to load into your own
            purchasing flow or paste into an email.
          </p>
        </div>
      </header>

      <section className="sourcing-actions" aria-label="Export options">
        <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" onClick={exportCsv}>
          Export CSV
        </button>
        <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={exportJson}>
          Export JSON
        </button>
        <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={exportMarkdown}>
          Export Markdown
        </button>
        <button
          type="button"
          className="ui-btn ui-btn--ghost ui-btn--sm"
          onClick={() => {
            void copyMarkdown()
          }}
        >
          {copied === 'md' ? 'Copied ✓' : 'Copy as table'}
        </button>
        <span className="sourcing-actions-hint">
          {selectedItems.length} part{selectedItems.length === 1 ? '' : 's'} · {totalQty} unit
          {totalQty === 1 ? '' : 's'} · est. {fmt(subtotal)}
        </span>
      </section>

      <ul className="sourcing-list">
        {selectedItems.map((it, i) => {
          const lineTotal = it.unitPrice * it.quantity
          return (
            <li
              key={it.partNo}
              className="sourcing-card reflow-item"
              style={{ '--reflow-i': Math.min(i, 8) } as CSSProperties}
            >
              <span className="sourcing-card-index" aria-hidden="true">
                {String(i + 1).padStart(2, '0')}
              </span>
              <div className="sourcing-card-img">
                {it.imageUrl ? (
                  <img src={it.imageUrl} alt="" />
                ) : (
                  <span className="sourcing-card-img-placeholder">IC</span>
                )}
              </div>

              <div className="sourcing-card-body">
                <div className="sourcing-card-row1">
                  <span className="sourcing-card-mpn">{it.mpn || it.partNo}</span>
                  {it.manufacturer ? (
                    <span className="sourcing-card-mfr">{it.manufacturer}</span>
                  ) : null}
                </div>
                {it.description ? <p className="sourcing-card-desc">{it.description}</p> : null}
                <div className="sourcing-card-meta">
                  <span>
                    <strong>Supplier:</strong> {it.supplier}
                  </span>
                  <span>
                    <strong>Supplier P/N:</strong> {it.partNo}
                  </span>
                  <span>
                    <strong>Qty:</strong> {it.quantity}
                  </span>
                  <span>
                    <strong>Unit:</strong> {fmt(it.unitPrice)}
                  </span>
                  <span>
                    <strong>Line:</strong> {fmt(lineTotal)}
                  </span>
                </div>
              </div>

              <div className="sourcing-card-actions">
                {safeUrl(it.productUrl) ? (
                  <a
                    href={safeUrl(it.productUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="ui-btn ui-btn--primary ui-btn--sm"
                  >
                    Buy on {it.supplier} ↗
                  </a>
                ) : (
                  <span className="sourcing-card-no-link">
                    No direct product link. Search {it.supplier} for {it.partNo}.
                  </span>
                )}
                {safeUrl(it.datasheetUrl) ? (
                  <a
                    href={safeUrl(it.datasheetUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="ui-btn ui-btn--ghost ui-btn--sm"
                  >
                    Datasheet ↗
                  </a>
                ) : null}
              </div>
            </li>
          )
        })}
      </ul>

      <footer className="sourcing-footer">
        <Link to="/cart" className="ui-btn ui-btn--ghost ui-btn--md">
          Back to cart
        </Link>
        <span className="sourcing-footer-note">
          Prices and stock can shift before you click "buy". Confirm on the supplier's page.
        </span>
      </footer>
    </div>
  )
}
