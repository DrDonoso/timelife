import type { TimelineSuggestionOut } from '../api/schema.gen'

/** Maximum length of `q` accepted by the API (`SearchQuery`, 200 characters). */
export const MAX_QUERY_LENGTH = 200

const EXCERPT_LENGTH = 120
const MAX_SUGGESTIONS = 8
const COMBINING_MARKS = /\p{M}/gu

/** Trimmed, single-spaced and capped to {@link MAX_QUERY_LENGTH} characters (code points). */
export function normalizeQuery(value: string | null | undefined): string {
  if (!value) return ''
  const collapsed = value.trim().replace(/\s+/gu, ' ')
  const chars = Array.from(collapsed)
  return chars.length > MAX_QUERY_LENGTH ? chars.slice(0, MAX_QUERY_LENGTH).join('').trimEnd() : collapsed
}

/** Accent- and case-insensitive form of one character (may expand: `ß` → `ss`, `ﬁ` → `fi`). */
function foldChar(char: string): string {
  return char.normalize('NFKD').replace(COMBINING_MARKS, '').toLowerCase().replace(/ß/gu, 'ss')
}

/** Accent- and case-insensitive form of `text` (same idea as the backend's `title_search`). */
export function foldText(text: string): string {
  let folded = ''
  for (const char of text) folded += foldChar(char)
  return folded
}

/** Distinct folded tokens of a query (empty for a blank query). */
export function searchTokens(query: string): string[] {
  return [...new Set(foldText(query).split(/\s+/u).filter(Boolean))]
}

/** True when every token appears in `text` (accent/case-insensitive). No tokens → true. */
export function matchesTokens(text: string, tokens: readonly string[]): boolean {
  const folded = foldText(text)
  return tokens.every((token) => folded.includes(token))
}

export interface TextSegment {
  text: string
  match: boolean
}

function foldWithOffsets(text: string) {
  // For each UTF-16 unit of the folded text: start/end offsets of its source character in `text`.
  let folded = ''
  const starts: number[] = []
  const ends: number[] = []
  let offset = 0
  for (const char of text) {
    const piece = foldChar(char)
    if (!piece && ends.length > 0) {
      // A combining mark (or other folded-away character) stays with the previous character.
      ends[ends.length - 1] = offset + char.length
    }
    for (let index = 0; index < piece.length; index += 1) {
      starts.push(offset)
      ends.push(offset + char.length)
    }
    folded += piece
    offset += char.length
  }
  return { folded, starts, ends }
}

/** Split the original text into highlighted and plain segments, including accents and expansions. */
export function highlightSegments(text: string, tokens: readonly string[]): TextSegment[] {
  if (!text) return []
  const { folded, starts, ends } = foldWithOffsets(text)
  const ranges: Array<[number, number]> = []
  for (const token of tokens) {
    if (!token) continue
    let from = folded.indexOf(token)
    while (from !== -1) {
      ranges.push([starts[from], ends[from + token.length - 1]])
      from = folded.indexOf(token, from + 1)
    }
  }
  if (ranges.length === 0) return [{ text, match: false }]

  const merged: Array<[number, number]> = []
  for (const [start, end] of ranges.toSorted((a, b) => a[0] - b[0] || a[1] - b[1])) {
    const last = merged.at(-1)
    if (last && start <= last[1]) last[1] = Math.max(last[1], end)
    else merged.push([start, end])
  }

  const segments: TextSegment[] = []
  let cursor = 0
  for (const [start, end] of merged) {
    if (start > cursor) segments.push({ text: text.slice(cursor, start), match: false })
    segments.push({ text: text.slice(start, end), match: true })
    cursor = end
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), match: false })
  return segments
}

/** Same original-text window as `timelife.text.note_excerpt`, measured in code points. */
function noteExcerpt(notes: string, tokens: readonly string[]): string | null {
  if (!notes || !tokens.length) return null
  const text = notes.trim().replace(/\s+/gu, ' ')
  const { folded, starts, ends } = foldWithOffsets(text)
  const hit = tokens
    .map((token) => ({ pos: folded.indexOf(token), token }))
    .filter(({ pos }) => pos >= 0)
    .toSorted((a, b) => a.pos - b.pos)[0]
  if (!hit) return null
  const chars = Array.from(text)
  if (chars.length <= EXCERPT_LENGTH) return text
  const first = Array.from(text.slice(0, starts[hit.pos])).length
  const size = Array.from(text.slice(starts[hit.pos], ends[hit.pos + hit.token.length - 1])).length
  const width = Math.max(EXCERPT_LENGTH, Math.min(size, MAX_QUERY_LENGTH))
  const padding = Math.floor(Math.max(0, width - size) / 2)
  const start = Math.max(0, Math.min(first - padding, chars.length - width))
  const end = start + width
  return (start ? '…' : '') + chars.slice(start, end).join('').trim() + (end < chars.length ? '…' : '')
}

interface Searchable {
  id: number
  title: string
  titleSearch?: string
  notes?: string
  location?: string | null
}

function titleRank(title: string, tokens: readonly string[], missing: number): number {
  if (missing) return missing === tokens.length ? 3 : 2
  const words = title.split(/[^\p{L}\p{N}]+/u)
  return tokens.every((token) => words.some((word) => word.startsWith(token))) ? 0 : 1
}

/** Only for the static demo and test API. The real app receives both lists from the server. */
export function searchTimeline<T extends Searchable>(items: T[], tokens: readonly string[]): { events: T[]; suggestions: TimelineSuggestionOut[] } {
  if (!tokens.length) return { events: items, suggestions: [] }
  const hits = []
  for (const event of items) {
    const title = event.titleSearch ?? foldText(event.title)
    const rest = tokens.filter((token) => !title.includes(token))
    if (rest.length && !matchesTokens(`${event.notes ?? ''} ${event.location ?? ''}`, rest)) continue
    hits.push({ event, rest, rank: titleRank(title, tokens, rest.length) })
  }
  const best = hits.toSorted((a, b) => a.rank - b.rank).slice(0, MAX_SUGGESTIONS)
  const suggestions = best.map(({ event, rest }) => {
    const place = foldText(event.location ?? '')
    return {
      event_id: event.id,
      title_match: rest.length < tokens.length,
      notes_excerpt: noteExcerpt(event.notes ?? '', rest),
      location: event.location && rest.some((token) => place.includes(token)) ? event.location : null,
    }
  })
  return { events: hits.map(({ event }) => event), suggestions }
}
