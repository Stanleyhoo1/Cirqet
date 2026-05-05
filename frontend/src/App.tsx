import { ReactNode } from 'react'
import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { AuthProvider } from './auth/AuthContext'
import { CartProvider } from './cart/CartContext'
import RequireAuth from './auth/RequireAuth'
import AppLayout from './layouts/AppLayout'
import Landing from './pages/Landing'
import Login from './pages/Login'
import Signup from './pages/Signup'
import Search from './pages/Search'
import Builder from './pages/Builder'
import Projects from './pages/Projects'
import Parts from './pages/Parts'
import Explore from './pages/Explore'
import Cart from './pages/Cart'
import Checkout from './pages/Checkout'
import CheckoutSuccess from './pages/CheckoutSuccess'
import Profile from './pages/Profile'

/** Wraps public routes so each gets the same 200ms fade-in on mount. */
function PublicFade({ children }: { children: ReactNode }) {
  const location = useLocation()
  return (
    <div key={location.pathname} className="route-fade">
      {children}
    </div>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<PublicFade><Landing /></PublicFade>} />
        <Route path="/login" element={<PublicFade><Login /></PublicFade>} />
        <Route path="/signup" element={<PublicFade><Signup /></PublicFade>} />

        <Route
          path="/app"
          element={
            <RequireAuth>
              <CartProvider>
                <AppLayout />
              </CartProvider>
            </RequireAuth>
          }
        >
          <Route index element={<Navigate to="/app/search" replace />} />
          <Route path="search" element={<Search />} />
          <Route path="build" element={<Builder />} />
          <Route path="projects" element={<Projects />} />
          <Route path="parts" element={<Parts />} />
          <Route path="explore" element={<Explore />} />
          <Route path="cart" element={<Cart />} />
          <Route path="checkout" element={<Checkout />} />
          <Route path="checkout/success" element={<CheckoutSuccess />} />
          <Route path="profile" element={<Profile />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  )
}
