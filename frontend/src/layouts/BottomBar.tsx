import { NavLink } from 'react-router-dom'
import { useCart } from '../cart/CartContext'
import { navItems } from './navigation'

/** Mobile-only bottom tab bar — visibility controlled by CSS @media. */
export default function BottomBar() {
  const { count } = useCart()

  return (
    <nav className="app-bottombar" aria-label="Mobile navigation">
      {navItems.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          className={({ isActive }) => `app-bottombar-link${isActive ? ' is-active' : ''}`}
          aria-label={item.label}
        >
          <span className="app-bottombar-icon">{item.icon}</span>
          {item.showCartBadge && count > 0 ? (
            <span className="app-bottombar-badge">{count}</span>
          ) : null}
          <span className="app-bottombar-label">{item.label}</span>
        </NavLink>
      ))}
    </nav>
  )
}
