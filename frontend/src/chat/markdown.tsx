import { ReactNode } from 'react'

/**
 * Tiny markdown renderer for chat-bubble text.
 *
 * Scope is intentionally narrow: the model emits a small subset of
 * GitHub-flavored Markdown (bold, italic, inline code, bullet/numbered
 * lists, blockquotes, line breaks). Pulling in `react-markdown` plus
 * `remark-gfm` would handle every edge case but adds ~80 KB and a
 * dependency-update story we don't need yet — the cases below cover
 * 100% of what the assistant actually produces today.
 *
 * Important: the input is the assistant's plain-text reply (server-side
 * trusted to that extent — the model can't return raw HTML and the API
 * doesn't echo user content into responses), so we still escape into
 * React via children rather than dangerouslySetInnerHTML. Inline
 * patterns like `**bold**` and `` `code` `` are split into React nodes.
 *
 * What's deliberately NOT supported: headings, links (the assistant
 * doesn't emit them today and unrestricted link rendering invites a
 * surface for prompt-injected URLs), tables, images, raw HTML.
 */

/* -------------------------------------------------------------------------- */
/* Inline pass — splits a single line into React nodes                         */
/* -------------------------------------------------------------------------- */

interface InlineRule {
  /** Regex with a capturing group for the inner text. Must be sticky-free
   *  (we re-build the regex per pass to avoid lastIndex carry-over). */
  pattern: RegExp
  render: (inner: string, key: string) => ReactNode
}

// Rule order matters: bold must come before italic so `**foo**` doesn't
// get half-eaten by `*foo*`. Inline code wins over both so `**not bold**`
// inside backticks renders verbatim.
const INLINE_RULES: InlineRule[] = [
  // Inline code: `…`. Backticks not allowed inside.
  {
    pattern: /`([^`]+)`/,
    render: (s, k) => (
      <code key={k} className="md-code">
        {s}
      </code>
    ),
  },
  // Bold: **…** or __…__. Inner can include any non-marker char.
  { pattern: /\*\*([^*\n]+)\*\*/, render: (s, k) => <strong key={k}>{s}</strong> },
  { pattern: /__([^_\n]+)__/, render: (s, k) => <strong key={k}>{s}</strong> },
  // Italic: *…* or _…_. Constrained to a single line.
  { pattern: /\*([^*\n]+)\*/, render: (s, k) => <em key={k}>{s}</em> },
  { pattern: /_([^_\n]+)_/, render: (s, k) => <em key={k}>{s}</em> },
]

/** Recursively split `text` against the inline rules, returning a flat
 *  array of strings + React nodes. Each rule consumes its match and
 *  recurses on the remaining halves so nested patterns (e.g. bold + italic)
 *  unwrap one layer at a time. */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  for (let i = 0; i < INLINE_RULES.length; i++) {
    const { pattern, render } = INLINE_RULES[i]
    const match = pattern.exec(text)
    if (!match) continue
    const before = text.slice(0, match.index)
    const after = text.slice(match.index + match[0].length)
    return [
      ...renderInline(before, `${keyPrefix}.b${i}`),
      render(match[1], `${keyPrefix}.r${i}`),
      ...renderInline(after, `${keyPrefix}.a${i}`),
    ]
  }
  // No rule matched — return as plain string. (Empty strings are fine,
  // React skips them in render output.)
  return text ? [text] : []
}

/* -------------------------------------------------------------------------- */
/* Block pass — groups lines into paragraphs / lists / blockquotes             */
/* -------------------------------------------------------------------------- */

type BlockKind = 'p' | 'ul' | 'ol' | 'blockquote'
interface Block {
  kind: BlockKind
  /** For `p` and `blockquote`: every line in the block.
   *  For `ul` / `ol`: each item's text (already stripped of marker). */
  lines: string[]
}

const UL_MARKER = /^\s*[-*+]\s+/
const OL_MARKER = /^\s*\d+\.\s+/
const BQ_MARKER = /^\s*>\s?/

function classifyLine(line: string): { kind: BlockKind; content: string } {
  if (UL_MARKER.test(line)) return { kind: 'ul', content: line.replace(UL_MARKER, '') }
  if (OL_MARKER.test(line)) return { kind: 'ol', content: line.replace(OL_MARKER, '') }
  if (BQ_MARKER.test(line)) return { kind: 'blockquote', content: line.replace(BQ_MARKER, '') }
  return { kind: 'p', content: line }
}

function parseBlocks(src: string): Block[] {
  const blocks: Block[] = []
  // Split on blank lines first so paragraphs are clearly separated.
  const sections = src.split(/\n\s*\n/)
  for (const section of sections) {
    const trimmed = section.replace(/\s+$/, '')
    if (!trimmed) continue
    const lines = trimmed.split('\n')
    let current: Block | null = null
    for (const line of lines) {
      if (!line.trim()) {
        // Blank line inside a section: only meaningful for splitting list
        // items from a trailing paragraph, but split() above already did
        // section-level splits. Just close any open block.
        if (current) {
          blocks.push(current)
          current = null
        }
        continue
      }
      const { kind, content } = classifyLine(line)
      if (
        current &&
        current.kind === kind &&
        (kind === 'ul' || kind === 'ol' || kind === 'blockquote')
      ) {
        current.lines.push(content)
      } else if (current && current.kind === 'p' && kind === 'p') {
        current.lines.push(content)
      } else {
        if (current) blocks.push(current)
        current = { kind, lines: [content] }
      }
    }
    if (current) blocks.push(current)
  }
  return blocks
}

/* -------------------------------------------------------------------------- */
/* Public component                                                            */
/* -------------------------------------------------------------------------- */

export function Markdown({ children }: { children: string }) {
  const blocks = parseBlocks(children)
  return (
    <div className="md-root">
      {blocks.map((block, bi) => {
        const key = `b${bi}`
        if (block.kind === 'ul') {
          return (
            <ul key={key} className="md-ul">
              {block.lines.map((l, li) => (
                <li key={li}>{renderInline(l, `${key}.${li}`)}</li>
              ))}
            </ul>
          )
        }
        if (block.kind === 'ol') {
          return (
            <ol key={key} className="md-ol">
              {block.lines.map((l, li) => (
                <li key={li}>{renderInline(l, `${key}.${li}`)}</li>
              ))}
            </ol>
          )
        }
        if (block.kind === 'blockquote') {
          return (
            <blockquote key={key} className="md-bq">
              {block.lines.map((l, li) => (
                <p key={li}>{renderInline(l, `${key}.${li}`)}</p>
              ))}
            </blockquote>
          )
        }
        // Paragraph — preserve hard line breaks (model often emits a
        // bare newline mid-paragraph for visual layout).
        return (
          <p key={key} className="md-p">
            {block.lines.map((l, li) => (
              <span key={li}>
                {renderInline(l, `${key}.${li}`)}
                {li < block.lines.length - 1 ? <br /> : null}
              </span>
            ))}
          </p>
        )
      })}
    </div>
  )
}
