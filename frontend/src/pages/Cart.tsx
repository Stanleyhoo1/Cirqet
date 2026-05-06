import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useCart, type CartItem } from '../cart/CartContext'
import { EmptyState } from '../components/ui'
import ComponentDetailModal, { type PartDetail } from '../components/parts/ComponentDetailModal'
import './cart.css'

const fmt = (n: number) => `$${n.toFixed(2)}`
const SHIPPING_FEE = 5.99
const FREE_SHIPPING_THRESHOLD = 50

const TrashIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 7h16" />
    <path d="M10 11v6M14 11v6" />
    <path d="M6 7v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7" />
    <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
  </svg>
)

/** Build a `PartDetail` shape from what the cart line stores so the same
 *  modal we use on search results can open from a cart row. */
function cartItemToPartDetail(it: CartItem): PartDetail {
  return {
    id: it.partNo,
    mpn: it.mpn ?? it.partNo,
    manufacturer: it.manufacturer,
    category: it.category,
    description: it.description,
    datasheet_url: it.datasheetUrl,
    image_url: it.imageUrl,
    listings: [
      {
        supplier: it.supplier,
        supplier_pn: it.partNo,
        price: it.unitPrice,
        stock: null,
        product_url: it.productUrl,
      },
    ],
  }
}

export default function Cart() {
  const { items, updateItem, updateQty, removeItem, clearCart } = useCart()
  const [selectedPart, setSelectedPart] = useState<PartDetail | null>(null)

  const allSelected = items.length > 0 && items.every((it) => it.selected)
  const someSelected = items.some((it) => it.selected) && !allSelected

  const toggleAll = () => {
    const next = !allSelected
    items.forEach((it) => updateItem(it.partNo, { selected: next }))
  }

  const { selectedCount, subtotal } = useMemo(() => {
    const sel = items.filter((it) => it.selected)
    return {
      selectedCount: sel.reduce((s, it) => s + it.quantity, 0),
      subtotal: sel.reduce((s, it) => s + it.unitPrice * it.quantity, 0),
    }
  }, [items])

  const shipping = subtotal === 0 ? 0 : subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : SHIPPING_FEE
  const total = subtotal + shipping

  if (items.length === 0) {
    return (
      <div className="cart-page-shell">
        <EmptyState
          title="Your cart is empty"
          message="Find parts in Explore, then add them here."
        />
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 18 }}>
          <Link to="/app/explore" className="ui-btn ui-btn--primary ui-btn--md">
            Browse parts
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="cart-page-shell">
      <div className="cart-layout">
        <section className="cart-items-card" aria-label="Cart items">
          <header className="cart-items-toolbar">
            <label className="cart-select-all">
              <input
                type="checkbox"
                checked={allSelected}
                ref={(el) => {
                  if (el) el.indeterminate = someSelected
                }}
                onChange={toggleAll}
              />
              <span>Select all ({items.length} {items.length === 1 ? 'item' : 'items'})</span>
            </label>
            <button type="button" className="cart-clear-btn" onClick={clearCart}>
              Clear cart
            </button>
          </header>

          {items.map((it) => (
            <article
              key={it.partNo}
              className="cart-line"
              onClick={() => setSelectedPart(cartItemToPartDetail(it))}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  setSelectedPart(cartItemToPartDetail(it))
                }
              }}
            >
              <label
                className="cart-line-check"
                aria-label={`Select ${it.partNo}`}
                onClick={(e) => e.stopPropagation()}
              >
                <input
                  type="checkbox"
                  checked={it.selected}
                  onChange={(e) => updateItem(it.partNo, { selected: e.target.checked })}
                />
              </label>

              <div className="cart-line-image" aria-hidden="true">
                {it.imageUrl
                  ? <img src={it.imageUrl} alt="" />
                  : <span className="cart-line-image-placeholder">IC</span>}
              </div>

              <div className="cart-line-info">
                <div>
                  <span className="cart-line-name">{it.name}</span>
                  <span className="cart-line-sku">· {it.partNo}</span>
                </div>
                {it.description ? <p className="cart-line-desc">{it.description}</p> : null}
                <span className="cart-line-supplier">{it.supplier}</span>
              </div>

              <span className="cart-line-unit">{fmt(it.unitPrice)}</span>

              <div className="cart-stepper-wrap" onClick={(e) => e.stopPropagation()}>
                <div className="cart-stepper" aria-label="Quantity">
                  <button
                    type="button"
                    className="cart-stepper-btn"
                    onClick={() => updateQty(it.partNo, Math.max(1, it.quantity - 1))}
                    disabled={it.quantity <= 1}
                    aria-label="Decrease quantity"
                  >
                    −
                  </button>
                  <input
                    type="number"
                    className="cart-stepper-input"
                    min={1}
                    value={it.quantity}
                    onChange={(e) => {
                      const n = parseInt(e.target.value, 10)
                      updateQty(it.partNo, Number.isFinite(n) && n > 0 ? n : 1)
                    }}
                  />
                  <button
                    type="button"
                    className="cart-stepper-btn"
                    onClick={() => updateQty(it.partNo, it.quantity + 1)}
                    aria-label="Increase quantity"
                  >
                    +
                  </button>
                </div>
              </div>

              <span className="cart-line-total">{fmt(it.unitPrice * it.quantity)}</span>

              <button
                type="button"
                className="cart-remove-btn"
                onClick={(e) => { e.stopPropagation(); removeItem(it.partNo) }}
                aria-label={`Remove ${it.partNo}`}
                title="Remove"
              >
                <TrashIcon />
              </button>
            </article>
          ))}
        </section>

        <aside className="cart-summary-card" aria-label="Order summary">
          <h2 className="cart-summary-title">Order summary</h2>

          <dl className="cart-summary-list">
            <div className="cart-summary-row">
              <dt>Selected items</dt>
              <dd>{selectedCount}</dd>
            </div>
            <div className="cart-summary-row">
              <dt>Subtotal</dt>
              <dd>{fmt(subtotal)}</dd>
            </div>
            <div className="cart-summary-row">
              <dt>Estimated shipping</dt>
              <dd>{shipping === 0 && subtotal > 0 ? 'Free' : fmt(shipping)}</dd>
            </div>
          </dl>

          <hr className="cart-summary-divider" />

          <dl className="cart-summary-list">
            <div className="cart-summary-row cart-summary-total">
              <dt>Total</dt>
              <dd>{fmt(total)}</dd>
            </div>
          </dl>

          <Link
            to="/app/checkout"
            className={`cart-summary-cta${selectedCount === 0 ? ' is-disabled' : ''}`}
            aria-disabled={selectedCount === 0}
          >
            Proceed to Checkout
          </Link>

          <p className="cart-summary-note">
            Free shipping on orders over {fmt(FREE_SHIPPING_THRESHOLD)}.
          </p>
        </aside>
      </div>

      <ComponentDetailModal part={selectedPart} onClose={() => setSelectedPart(null)} />
    </div>
  )
}
