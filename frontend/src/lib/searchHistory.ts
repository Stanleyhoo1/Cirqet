const KEY = 'cirqet_search_history'
const MAX_ENTRIES = 50

export interface SearchHistoryEntry {
  query: string
  timestamp: number
  resultCount: number
  tags?: string[]
}

export function setSearchHistory(entries: SearchHistoryEntry[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES)))
  } catch {
    /* ignore */
  }
}

export function removeSearchHistoryAt(timestamp: number): void {
  setSearchHistory(getSearchHistory().filter((e) => e.timestamp !== timestamp))
}

export function clearSearchHistory(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* ignore */
  }
}

export function appendSearchHistory(entry: SearchHistoryEntry): void {
  try {
    const list = getSearchHistory()
    list.unshift(entry)
    const trimmed = list.slice(0, MAX_ENTRIES)
    localStorage.setItem(KEY, JSON.stringify(trimmed))
  } catch {
    /* localStorage unavailable — silently ignore */
  }
}

export function getSearchHistory(): SearchHistoryEntry[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}
