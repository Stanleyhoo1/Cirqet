import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'

export type ThemePref = 'auto' | 'dark' | 'light'

export interface NotificationPrefs {
  orderUpdates: boolean
  stockAlerts: boolean
  marketing: boolean
}

const THEME_KEY = 'cirqet_theme'
const NOTIF_KEY = 'cirqet_notifications'

const DEFAULT_NOTIFS: NotificationPrefs = {
  orderUpdates: true,
  stockAlerts: true,
  marketing: false,
}

export function getStoredTheme(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY)
    if (v === 'dark' || v === 'light' || v === 'auto') return v
  } catch {
    /* ignore */
  }
  return 'auto'
}

export function effectiveTheme(pref: ThemePref): 'dark' | 'light' {
  if (pref === 'dark' || pref === 'light') return pref
  if (typeof window === 'undefined') return 'dark'
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

export function applyTheme(pref: ThemePref): void {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.theme = effectiveTheme(pref)
}

/* Theme pref lives in a module-level store so every subscriber (Profile,
   the sidebar toggle) sees the same value and re-renders on change. */
let themePref: ThemePref | null = null
const themeListeners = new Set<() => void>()
let osListenerAttached = false

function getThemePref(): ThemePref {
  if (themePref === null) themePref = getStoredTheme()
  return themePref
}

/* One app-lifetime OS listener; only acts while the pref is 'auto'. */
function attachOsListener(): void {
  if (osListenerAttached || typeof window === 'undefined') return
  osListenerAttached = true
  const mq = window.matchMedia('(prefers-color-scheme: light)')
  mq.addEventListener?.('change', () => {
    if (getThemePref() === 'auto') applyTheme('auto')
  })
}

export function setThemePref(pref: ThemePref): void {
  themePref = pref
  try {
    localStorage.setItem(THEME_KEY, pref)
  } catch {
    /* ignore */
  }
  applyTheme(pref)
  for (const listener of themeListeners) listener()
}

function subscribeTheme(listener: () => void): () => void {
  attachOsListener()
  themeListeners.add(listener)
  return () => {
    themeListeners.delete(listener)
  }
}

export function useTheme() {
  const pref = useSyncExternalStore(subscribeTheme, getThemePref)
  return [pref, setThemePref] as const
}

function readNotifs(): NotificationPrefs {
  try {
    const raw = localStorage.getItem(NOTIF_KEY)
    if (!raw) return DEFAULT_NOTIFS
    return { ...DEFAULT_NOTIFS, ...(JSON.parse(raw) as Partial<NotificationPrefs>) }
  } catch {
    return DEFAULT_NOTIFS
  }
}

export function useNotifications() {
  const [prefs, setPrefs] = useState<NotificationPrefs>(readNotifs)

  useEffect(() => {
    try {
      localStorage.setItem(NOTIF_KEY, JSON.stringify(prefs))
    } catch {
      /* ignore */
    }
  }, [prefs])

  const update = useCallback((patch: Partial<NotificationPrefs>) => {
    setPrefs((prev) => ({ ...prev, ...patch }))
  }, [])

  return [prefs, update] as const
}

export function exportUserData(payload: object, filename = 'cirqet-data.json'): void {
  if (typeof document === 'undefined') return
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
