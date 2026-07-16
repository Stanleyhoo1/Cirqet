import { ReactNode } from 'react'
import { BuilderIcon, MyProjectsIcon, SaveIcon, IdeaIcon, CompassIcon, CartIcon } from './icons'

export type NavItem = {
  to: string
  label: string
  icon: ReactNode
  showCartBadge?: boolean
}

export const navItems: NavItem[] = [
  { to: '/explore', label: 'Explore', icon: CompassIcon() },
  { to: '/build', label: 'Project Builder', icon: BuilderIcon() },
  { to: '/builds', label: 'Saved Builds', icon: SaveIcon() },
  { to: '/my-projects', label: 'My Projects', icon: MyProjectsIcon() },
  { to: '/projects', label: 'Project Ideas', icon: IdeaIcon() },
  { to: '/cart', label: 'Cart', icon: CartIcon(), showCartBadge: true },
]

export const ROUTE_TITLES: Record<string, string> = {
  '/explore': 'Explore',
  '/build': 'Project Builder',
  '/builds': 'Saved Builds',
  '/my-projects': 'My Projects',
  '/projects': 'Project Ideas',
  '/cart': 'Shopping Cart',
  '/checkout': 'Checkout',
  '/checkout/success': 'Order placed',
  '/profile': 'Profile',
}

export function titleForPath(pathname: string): string {
  if (ROUTE_TITLES[pathname]) return ROUTE_TITLES[pathname]
  // Fall back to the longest matching prefix.
  const match = Object.keys(ROUTE_TITLES)
    .filter((p) => pathname.startsWith(p))
    .sort((a, b) => b.length - a.length)[0]
  return match ? ROUTE_TITLES[match] : 'CirqetAI'
}
