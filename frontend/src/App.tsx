import { ReactNode } from 'react'
import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { AuthProvider } from './auth/AuthContext'
import { CartProvider } from './cart/CartContext'
import RequireAuth from './auth/RequireAuth'
import AppLayout from './layouts/AppLayout'
import LandingV2 from './pages/LandingV2'
import About from './pages/About'
import Pricing from './pages/Pricing'
import Suppliers from './pages/Suppliers'
import Changelog from './pages/Changelog'
import Contact from './pages/Contact'
import { Privacy, Terms } from './pages/Legal'
import Login from './pages/Login'
import Signup from './pages/Signup'
import ForgotPassword from './pages/ForgotPassword'
import ResetPassword from './pages/ResetPassword'
import Redeem from './pages/Redeem'
import AdminKeyGate from './pages/admin/AdminKeyGate'
import AdminDashboard from './pages/admin/Dashboard'
import AdminUsers from './pages/admin/Users'
import AdminComponents from './pages/admin/Components'
import AdminCodes from './pages/admin/Codes'
import AdminAuditLog from './pages/admin/AuditLog'
import Builder from './pages/Builder'
import SavedBuilds from './pages/SavedBuilds'
import MyProjects from './pages/MyProjects'
import Projects from './pages/Projects'
import Explore from './pages/Explore'
import Cart from './pages/Cart'
import Checkout from './pages/Checkout'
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

/** Preserve ?q= when redirecting legacy /search → /explore. */
function SearchRedirect() {
  const { search } = useLocation()
  return <Navigate to={`/explore${search}`} replace />
}

/** Legacy /app/* URLs (old bookmarks, the backend's OAuth success redirect)
 *  → the flat paths, preserving the query string. `/app` alone lands on
 *  Explore, same as the old index route. */
function LegacyAppRedirect() {
  const { pathname, search } = useLocation()
  const rest = pathname.replace(/^\/app\/?/, '')
  return <Navigate to={`/${rest || 'explore'}${search}`} replace />
}

/* Admin panel mount path lives in env so the URL itself is part of the
 * "secret." If it's missing we render no admin routes at all — better to
 * 404 than expose them at a predictable default. */
const ADMIN_PATH: string = (import.meta.env.VITE_ADMIN_PATH as string | undefined) ?? ''

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route
          path="/"
          element={
            <PublicFade>
              <LandingV2 />
            </PublicFade>
          }
        />
        <Route
          path="/about"
          element={
            <PublicFade>
              <About />
            </PublicFade>
          }
        />
        <Route
          path="/pricing"
          element={
            <PublicFade>
              <Pricing />
            </PublicFade>
          }
        />
        <Route
          path="/suppliers"
          element={
            <PublicFade>
              <Suppliers />
            </PublicFade>
          }
        />
        <Route
          path="/changelog"
          element={
            <PublicFade>
              <Changelog />
            </PublicFade>
          }
        />
        <Route
          path="/contact"
          element={
            <PublicFade>
              <Contact />
            </PublicFade>
          }
        />
        <Route
          path="/privacy"
          element={
            <PublicFade>
              <Privacy />
            </PublicFade>
          }
        />
        <Route
          path="/terms"
          element={
            <PublicFade>
              <Terms />
            </PublicFade>
          }
        />
        <Route
          path="/login"
          element={
            <PublicFade>
              <Login />
            </PublicFade>
          }
        />
        <Route
          path="/signup"
          element={
            <PublicFade>
              <Signup />
            </PublicFade>
          }
        />
        <Route
          path="/forgot"
          element={
            <PublicFade>
              <ForgotPassword />
            </PublicFade>
          }
        />
        <Route
          path="/reset-password"
          element={
            <PublicFade>
              <ResetPassword />
            </PublicFade>
          }
        />
        <Route
          path="/redeem"
          element={
            <PublicFade>
              <Redeem />
            </PublicFade>
          }
        />

        {/* Authenticated app — flat top-level paths (pathless layout route
            supplies auth guard, cart context, and the sidebar shell). */}
        <Route
          element={
            <RequireAuth>
              <CartProvider>
                <AppLayout />
              </CartProvider>
            </RequireAuth>
          }
        >
          <Route path="/build" element={<Builder />} />
          <Route path="/builds" element={<SavedBuilds />} />
          <Route path="/my-projects" element={<MyProjects />} />
          <Route path="/projects" element={<Projects />} />
          <Route path="/explore" element={<Explore />} />
          <Route path="/cart" element={<Cart />} />
          <Route path="/checkout" element={<Checkout />} />
          {/* /checkout/success used to render after a (simulated) payment; the
              checkout page is now a sourcing list with no payment step, so the
              route is unreachable. Falls through to the catch-all below. */}
          <Route path="/profile" element={<Profile />} />
        </Route>

        {/* Legacy aliases — old names and the retired /app/* prefix. */}
        <Route path="/search" element={<SearchRedirect />} />
        <Route path="/parts" element={<Navigate to="/explore" replace />} />
        <Route path="/app/*" element={<LegacyAppRedirect />} />

        {ADMIN_PATH ? (
          <Route path={`/${ADMIN_PATH}`} element={<AdminKeyGate />}>
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<AdminDashboard />} />
            <Route path="users" element={<AdminUsers />} />
            <Route path="components" element={<AdminComponents />} />
            <Route path="codes" element={<AdminCodes />} />
            <Route path="audit" element={<AdminAuditLog />} />
          </Route>
        ) : null}

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  )
}
