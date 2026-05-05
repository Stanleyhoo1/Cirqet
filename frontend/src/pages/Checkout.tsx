import { FormEvent, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useCart, type CartItem } from '../cart/CartContext'
import { EmptyState } from '../components/ui'
import './checkout.css'

const fmt = (n: number) => `$${n.toFixed(2)}`
const SHIPPING_FEE = 5.99
const FREE_SHIPPING_THRESHOLD = 50

interface PaymentRequestCtor {
  new (...args: unknown[]): unknown
}

interface ApplePaySessionLike {
  canMakePayments(): boolean
}

function detectWallets() {
  if (typeof window === 'undefined') return { apple: false, google: false }
  const w = window as unknown as {
    PaymentRequest?: PaymentRequestCtor
    ApplePaySession?: ApplePaySessionLike
  }
  const apple = !!w.ApplePaySession && (() => {
    try { return w.ApplePaySession!.canMakePayments() } catch { return false }
  })()
  const google = !!w.PaymentRequest
  return { apple, google }
}

function digitsOnly(s: string) {
  return s.replace(/\D/g, '')
}
function formatCardNumber(s: string) {
  return digitsOnly(s).slice(0, 19).replace(/(.{4})/g, '$1 ').trim()
}
function formatExpiry(s: string) {
  const d = digitsOnly(s).slice(0, 4)
  return d.length <= 2 ? d : `${d.slice(0, 2)}/${d.slice(2)}`
}

export default function Checkout() {
  const { items, clearCart } = useCart()
  const navigate = useNavigate()

  const [number, setNumber] = useState('')
  const [name, setName] = useState('')
  const [expiry, setExpiry] = useState('')
  const [cvc, setCvc] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const [{ apple, google }, setWallets] = useState({ apple: false, google: false })
  useEffect(() => {
    setWallets(detectWallets())
  }, [])

  const selectedItems = useMemo<CartItem[]>(() => items.filter((it) => it.selected), [items])

  const subtotal = useMemo(
    () => selectedItems.reduce((s, it) => s + it.unitPrice * it.quantity, 0),
    [selectedItems],
  )
  const shipping = subtotal === 0 ? 0 : subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : SHIPPING_FEE
  const total = subtotal + shipping

  const finishCheckout = () => {
    const ref = `CRQ-${Date.now().toString(36).toUpperCase().slice(-6)}-${Math.floor(
      Math.random() * 9000 + 1000,
    )}`
    clearCart()
    navigate('/app/checkout/success', { replace: true, state: { ref, total } })
  }

  const handleCardSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (selectedItems.length === 0) return
    const digits = digitsOnly(number)
    if (digits.length < 13 || digits.length > 19) {
      setError('Enter a valid card number.')
      return
    }
    if (!name.trim()) {
      setError('Enter the name on the card.')
      return
    }
    if (!/^\d{2}\/\d{2}$/.test(expiry)) {
      setError('Expiry must be MM/YY.')
      return
    }
    if (!/^\d{3,4}$/.test(cvc)) {
      setError('CVC must be 3 or 4 digits.')
      return
    }
    setError('')
    setSubmitting(true)
    // Simulated payment
    window.setTimeout(finishCheckout, 600)
  }

  const handleWallet = (provider: 'apple' | 'google') => {
    setError('')
    setSubmitting(true)
    window.setTimeout(() => {
      setSubmitting(false)
      finishCheckout()
    }, 400)
    void provider
  }

  if (selectedItems.length === 0) {
    return (
      <div className="checkout-page-shell">
        <EmptyState
          title="Nothing to check out"
          message="Select at least one item in your cart before proceeding to payment."
        />
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 18 }}>
          <Link to="/app/cart" className="ui-btn ui-btn--ghost ui-btn--md">
            Back to cart
          </Link>
        </div>
      </div>
    )
  }

  const showWallets = apple || google

  return (
    <div className="checkout-page-shell">
      <div className="checkout-layout">
        <section className="checkout-card">
          <h2 className="checkout-section-title">Payment</h2>

          {showWallets ? (
            <>
              <div className="checkout-wallets">
                {apple ? (
                  <button
                    type="button"
                    className="wallet-btn wallet-btn--apple"
                    onClick={() => handleWallet('apple')}
                    disabled={submitting}
                    aria-label="Pay with Apple Pay"
                  >
                     Pay
                  </button>
                ) : null}
                {google ? (
                  <button
                    type="button"
                    className="wallet-btn wallet-btn--google"
                    onClick={() => handleWallet('google')}
                    disabled={submitting}
                    aria-label="Pay with Google Pay"
                  >
                    G Pay
                  </button>
                ) : null}
              </div>
              <div className="checkout-divider"><span>or pay with card</span></div>
            </>
          ) : null}

          <form className="checkout-form" onSubmit={handleCardSubmit} noValidate>
            <div className="checkout-field">
              <label className="checkout-label" htmlFor="cc-number">Card number</label>
              <input
                id="cc-number"
                className="checkout-input"
                type="text"
                inputMode="numeric"
                autoComplete="cc-number"
                placeholder="1234 5678 9012 3456"
                value={number}
                onChange={(e) => setNumber(formatCardNumber(e.target.value))}
                required
              />
            </div>

            <div className="checkout-field">
              <label className="checkout-label" htmlFor="cc-name">Name on card</label>
              <input
                id="cc-name"
                className="checkout-input checkout-input--name"
                type="text"
                autoComplete="cc-name"
                placeholder="Ada Lovelace"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

            <div className="checkout-row">
              <div className="checkout-field">
                <label className="checkout-label" htmlFor="cc-expiry">Expiry</label>
                <input
                  id="cc-expiry"
                  className="checkout-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="cc-exp"
                  placeholder="MM/YY"
                  value={expiry}
                  onChange={(e) => setExpiry(formatExpiry(e.target.value))}
                  required
                />
              </div>
              <div className="checkout-field">
                <label className="checkout-label" htmlFor="cc-cvc">CVC</label>
                <input
                  id="cc-cvc"
                  className="checkout-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="cc-csc"
                  placeholder="123"
                  value={cvc}
                  onChange={(e) => setCvc(digitsOnly(e.target.value).slice(0, 4))}
                  required
                />
              </div>
            </div>

            {error ? <div className="checkout-error" role="alert">{error}</div> : null}

            <button type="submit" className="checkout-submit" disabled={submitting}>
              {submitting ? 'Processing…' : `Pay ${fmt(total)}`}
            </button>
          </form>
        </section>

        <aside className="checkout-summary" aria-label="Order summary">
          <h2 className="checkout-section-title">Order summary</h2>

          <ul className="checkout-summary-list">
            {selectedItems.map((it) => (
              <li key={it.partNo} className="checkout-summary-item">
                <div>
                  <div>{it.name}</div>
                  <div className="checkout-summary-item-meta">
                    {it.partNo} · qty {it.quantity}
                  </div>
                </div>
                <div className="checkout-summary-item-total">{fmt(it.unitPrice * it.quantity)}</div>
              </li>
            ))}
          </ul>

          <hr className="checkout-summary-divider" />

          <dl className="checkout-totals">
            <div className="checkout-totals-row">
              <dt>Subtotal</dt>
              <dd>{fmt(subtotal)}</dd>
            </div>
            <div className="checkout-totals-row">
              <dt>Shipping</dt>
              <dd>{shipping === 0 ? 'Free' : fmt(shipping)}</dd>
            </div>
            <div className="checkout-totals-row checkout-totals-row--grand">
              <dt>Total</dt>
              <dd>{fmt(total)}</dd>
            </div>
          </dl>
        </aside>
      </div>
    </div>
  )
}
