import type { EventOut, ImageOut } from '../../api/schema.gen'

export interface Book {
  year: string
  names: string
  entries: {
    id: number
    title: string
    image: Pick<ImageOut, 'display_url'> | undefined
    date: string | null
    location: string | null
    notes: string
  }[]
}

export function coverOf(event: EventOut) {
  return event.images.find((image) => image.id === event.cover_image_id)
}

export class BookImageError extends Error {
  readonly eventId: number

  constructor(eventId: number) {
    super('Could not load the yearbook photo')
    this.eventId = eventId
  }
}

/** Share the same small pool across selection changes, retries and PDF preparation. */
export function createBookQueue() {
  const waiting: (() => void)[] = []
  let available = 4
  return async function run<T>(signal: AbortSignal, load: () => Promise<T>): Promise<T> {
    if (available > 0) available--
    else await new Promise<void>((resolve) => waiting.push(resolve))
    try {
      signal.throwIfAborted()
      return await load()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else available++
    }
  }
}

/** Prefer a word boundary. A long unbroken word can wrap, but never split a surrogate pair. */
export function fittingText(text: string, fits: (part: string) => boolean): string {
  if (fits(text)) return text
  const characters = Array.from(text)
  let low = 0
  let high = characters.length
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2)
    if (fits(characters.slice(0, middle).join(''))) low = middle
    else high = middle
  }
  const part = characters.slice(0, low).join('')
  const boundary = part.search(/\S+$/u)
  return boundary > 0 && !/\s/u.test(characters[low]) ? part.slice(0, boundary) : part
}
