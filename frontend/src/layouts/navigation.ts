import { ReactNode } from 'react'
import { BuilderIcon, MyProjectsIcon, SaveIcon, IdeaIcon, CompassIcon, CartIcon } from './icons'

export type NavItem = {
  to: string
  label: string
  icon: ReactNode
  showCartBadge?: boolean
}

export const navItems: NavItem[] = [
  { to: '/app/explore', label: 'Explore', icon: CompassIcon() },
  { to: '/app/build', label: 'Project Builder', icon: BuilderIcon() },
  { to: '/app/builds', label: 'Saved Builds', icon: SaveIcon() },
  { to: '/app/my-projects', label: 'My Projects', icon: MyProjectsIcon() },
  { to: '/app/projects', label: 'Project Ideas', icon: IdeaIcon() },
  { to: '/app/cart', label: 'Cart', icon: CartIcon(), showCartBadge: true },
]

export const ROUTE_TITLES: Record<string, string> = {
  '/app/explore': 'Explore',
  '/app/build': 'Project Builder',
  '/app/builds': 'Saved Builds',
  '/app/my-projects': 'My Projects',
  '/app/projects': 'Project Ideas',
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
