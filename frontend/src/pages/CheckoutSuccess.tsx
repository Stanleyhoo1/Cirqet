import { Link, useLocation } from 'react-router-dom'
import './checkout.css'

interface SuccessState {
  ref?: string
  total?: number
}

export default function CheckoutSuccess() {
  const location = useLocation()
  const state = (location.state as SuccessState | null) ?? {}
  const ref = state.ref ?? `CRQ-${Date.now().toString(36).toUpperCase().slice(-6)}`

  return (
    <div className="checkout-success-shell">
      <span className="checkout-success-icon" aria-hidden="true">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m5 12 5 5L20 7" />
        </svg>
      </span>

      <h1 className="checkout-success-title">Order placed</h1>
      <p className="checkout-success-msg">
        Thanks, your order has been received. We'll email a confirmation with tracking shortly.
        {state.total != null ? ` Charged $${state.total.toFixed(2)}.` : ''}
      </p>

      <p className="checkout-success-ref" aria-label="Order reference">
        {ref}
      </p>

      <div className="checkout-success-actions">
        <Link to="/explore" className="ui-btn ui-btn--primary ui-btn--md">
          Continue browsing
        </Link>
        <Link to="/cart" className="ui-btn ui-btn--ghost ui-btn--md">
          Back to cart
        </Link>
      </div>
    </div>
  )
}
