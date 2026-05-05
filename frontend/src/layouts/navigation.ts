import { ReactNode } from 'react'
import { SearchIcon, BuilderIcon, IdeaIcon, TrophyIcon, CompassIcon, CartIcon } from './icons'

export type NavItem = {
  to: string
  label: string
  icon: ReactNode
  showCartBadge?: boolean
}

export const navItems: NavItem[] = [
  { to: '/app/search', label: 'Component Search', icon: SearchIcon() },
  { to: '/app/build', label: 'Project Builder', icon: BuilderIcon() },
  { to: '/app/projects', label: 'Project Ideas', icon: IdeaIcon() },
  { to: '/app/parts', label: 'Top Parts', icon: TrophyIcon() },
  { to: '/app/explore', label: 'Explore', icon: CompassIcon() },
  { to: '/app/cart', label: 'Cart', icon: CartIcon(), showCartBadge: true },
]

export const ROUTE_TITLES: Record<string, string> = {
  '/app/search': 'Component Search',
  '/app/build': 'Project Builder',
  '/app/projects': 'Project Ideas',
  '/app/parts': 'Top Parts',
  '/app/explore': 'Explore',
  '/app/cart': 'Shopping Cart',
  '/app/checkout': 'Checkout',
  '/app/checkout/success': 'Order placed',
  '/app/profile': 'Profile',
}

export function titleForPath(pathname: string): string {
  if (ROUTE_TITLES[pathname]) return ROUTE_TITLES[pathname]
  // Fall back to the longest matching prefix.
  const match = Object.keys(ROUTE_TITLES)
    .filter((p) => pathname.startsWith(p))
    .sort((a, b) => b.length - a.length)[0]
  return match ? ROUTE_TITLES[match] : 'CirqetAI'
}
