import { useEffect } from 'react'

const DEFAULT_TITLE = 'CirqetAI — AI-Powered Electronics Sourcing'

function setMetaDescription(content: string): void {
  if (typeof document === 'undefined') return
  let tag = document.querySelector('meta[name="description"]')
  if (!tag) {
    tag = document.createElement('meta')
    tag.setAttribute('name', 'description')
    document.head.appendChild(tag)
  }
  tag.setAttribute('content', content)
}

/**
 * Set the document `<title>` and meta description for a page.
 *
 * - `title` is shown in the tab and search results.
 * - `description` is only used by search engines; pass it on public pages.
 */
export function useDocumentMeta(title: string, description?: string): void {
  useEffect(() => {
    document.title = title ? `${title} · CirqetAI` : DEFAULT_TITLE
    if (description) setMetaDescription(description)
  }, [title, description])
}
