/**
 * Inline icon set used by the AppShell.
 * Each export is a function returning a fresh JSX element so it can be
 * embedded in plain object configs (see navigation.ts).
 */

const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
}

export const SearchIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
)

export const IdeaIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M9 18h6" />
    <path d="M10 21h4" />
    <path d="M12 3a6 6 0 0 0-4 10.5c.7.8 1 1.4 1 2.5v1h6v-1c0-1.1.3-1.7 1-2.5A6 6 0 0 0 12 3Z" />
  </svg>
)

export const TrophyIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M8 4h8v5a4 4 0 0 1-8 0V4Z" />
    <path d="M8 6H5a2 2 0 0 0 0 4h3" />
    <path d="M16 6h3a2 2 0 0 1 0 4h-3" />
    <path d="M10 14h4" />
    <path d="M9 20h6" />
    <path d="M12 14v6" />
  </svg>
)

export const CompassIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="m15 9-2 5-5 2 2-5 5-2Z" />
  </svg>
)

export const CartIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <circle cx="9" cy="20" r="1.4" />
    <circle cx="17" cy="20" r="1.4" />
    <path d="M3 4h2l2.2 10.2a1 1 0 0 0 1 .8h8.7a1 1 0 0 0 1-.8L20 7H7.3" />
  </svg>
)

export const LogoutIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" />
    <path d="m9 8-4 4 4 4" />
    <path d="M5 12h11" />
  </svg>
)

export const SidebarToggleIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M9 4v16" />
  </svg>
)

export const BuilderIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M7 10h2v2H7zM11 10h2v2h-2zM15 10h2v2h-2zM7 14h6" />
    <path d="M3 9h2M3 13h2M19 9h2M19 13h2" />
  </svg>
)

export const MyProjectsIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
    <path d="M8 13h8M8 16h5" />
  </svg>
)

export const SaveIcon = () => (
  <svg viewBox="0 0 24 24" {...stroke} aria-hidden="true">
    <path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
    <path d="M8 3v5h7M8 21v-6h8v6" />
  </svg>
)
