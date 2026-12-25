import { IconChevronLeft, IconChevronRight, IconHeart, IconMapPin, IconSparkle } from '@tabler/icons-react'
import { useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { IconButton } from '../../components/IconButton'
import { cx } from '../../components/utils'
import { useI18n } from '../../i18n'
import { ThemeScope, useThemeColors } from '../../theme/useThemeColors'
import { fittingText, type Book } from './yearbook'
import styles from './Album.module.css'

type Sheet =
  | { kind: 'cover'; year: string; names: string }
  | ({ kind: 'entry'; captionSize?: string } & Book['entries'][number])
  | { kind: 'continued'; notes: string }

interface PageProps {
  sheet: Sheet
  number: number
  mode: 'preview' | 'measure' | 'print'
  onImageError?: (id: number) => void
}

function Page({ sheet, number, mode, onImageError }: PageProps) {
  const { t, formatDate } = useI18n()
  const { palette } = useThemeColors()
  const entry = sheet.kind === 'entry' ? sheet : null
  return (
    <article
      data-theme="light"
      data-palette={palette}
      className={cx(styles.sheet, sheet.kind === 'cover' && styles.cover)}
    >
      <ThemeScope mode="light">
        <div className={styles.content} style={{ fontSize: entry?.captionSize }}>
          {sheet.kind === 'cover' ? (
            <>
              <div className={styles.emblem} aria-hidden="true">
                <IconSparkle /><IconHeart /><IconSparkle />
              </div>
              <p className={styles.names}>{sheet.names}</p>
              <h2 className={styles.coverTitle}>{t('admin.yearbook.cover')} <span>{sheet.year}</span></h2>
              <span className={styles.flourish} aria-hidden="true" />
            </>
          ) : (
            <>
              {entry && (
                <>
                  {entry.image ? (
                    <div className={styles.photo}>
                      {mode !== 'measure' && (
                        <img
                          alt=""
                          src={mode === 'preview' ? entry.image.display_url : undefined}
                          data-src={mode === 'print' ? entry.image.display_url : undefined}
                          data-event={entry.id}
                          onError={() => onImageError?.(entry.id)}
                        />
                      )}
                    </div>
                  ) : <IconHeart className={styles.heart} aria-hidden="true" />}
                  <h2 className={styles.title}>{entry.title}</h2>
                  {entry.date && <time className={styles.date} dateTime={entry.date}>{formatDate(entry.date, 'long')}</time>}
                  {entry.location && (
                    <p className={styles.place}><IconMapPin aria-hidden="true" /> {entry.location}</p>
                  )}
                  <span className={styles.flourish} aria-hidden="true" />
                </>
              )}
              {(sheet.notes || mode === 'measure') && <p className={styles.notes}>{mode === 'measure' ? null : sheet.notes}</p>}
            </>
          )}
        </div>
        {sheet.kind !== 'cover' && <span className={styles.number} aria-hidden="true">{number}</span>}
      </ThemeScope>
    </article>
  )
}

/** Fit the caption below the fixed photo before filling the remaining space with notes. */
function fitCaption(body: HTMLElement) {
  for (let size = 7; size >= 2 && body.scrollHeight > body.clientHeight; size -= 0.5) {
    body.style.fontSize = `${size}cqw`
  }
  return body.style.fontSize
}

function textForPage(notes: string, body: HTMLElement) {
  const paragraph = body.querySelector<HTMLElement>(`.${styles.notes}`)
  if (!paragraph) throw new Error('Missing yearbook text measurement area')
  return fittingText(notes, (part) => {
    paragraph.textContent = part
    return body.scrollHeight <= body.clientHeight
  })
}

/** Measure at paper width, not the size of the phone or the current spread. */
function paginate(originals: Sheet[], ruler: HTMLDivElement) {
  const bodies = ruler.querySelectorAll<HTMLElement>(`.${styles.content}`)
  const continuation = bodies[bodies.length - 1]
  const pages: Sheet[] = []
  let index = 0
  for (const sheet of originals) {
    if (sheet.kind !== 'entry') {
      pages.push(sheet)
      continue
    }
    const body = bodies[index++]
    const captionSize = fitCaption(body)
    const first = sheet.notes && textForPage(sheet.notes, body)
    pages.push({ ...sheet, captionSize, notes: first })
    let remaining = sheet.notes.slice(first.length)
    while (remaining) {
      const notes = textForPage(remaining, continuation)
      if (!notes) throw new Error('A yearbook page cannot fit a single character')
      pages.push({ kind: 'continued', notes })
      remaining = remaining.slice(notes.length)
    }
  }
  return pages
}

export function useAlbumPages(book: Book | null) {
  const { lang } = useI18n()
  const originals = useMemo<Sheet[]>(() => book ? [
    { kind: 'cover', year: book.year, names: book.names },
    ...book.entries.map((entry) => ({ ...entry, kind: 'entry' as const })),
  ] : [], [book])
  const ruler = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<{ source: Sheet[]; lang: string; pages: Sheet[] } | null>(null)
  const measured = layout?.source === originals && layout.lang === lang ? layout.pages : null
  const measure = originals.length > 0 && !measured
  useLayoutEffect(() => {
    const node = ruler.current
    if (!measure || !node) return
    let current = true
    void Promise.resolve(document.fonts?.ready).then(() => {
      if (current) setLayout({ source: originals, lang, pages: paginate(originals, node) })
    })
    return () => { current = false }
  }, [originals, lang, measure])

  return {
    pages: measured ?? [],
    ruler: measure && (
      <div className={styles.ruler} ref={ruler} inert aria-hidden="true">
        {originals.map((sheet, index) => sheet.kind === 'entry' && <Page key={index} mode="measure" sheet={sheet} number={0} />)}
        <Page mode="measure" sheet={{ kind: 'continued', notes: '' }} number={0} />
      </div>
    ),
  }
}

export function AlbumPreview({ pages, single, onImageError }: {
  pages: Sheet[]
  single: boolean
  onImageError: (id: number) => void
}) {
  const { t } = useI18n()
  const [position, setPosition] = useState(0)
  const total = pages.length
  if (!total) return null
  const current = Math.min(position, total - 1)
  if (current !== position) setPosition(current)
  const first = single || current === 0 ? current : current - (current + 1) % 2
  const last = single || first === 0 ? first : Math.min(first + 1, total - 1)
  const pair = first !== last
  return (
    <>
      <div className={cx(styles.book, pair && styles.spread, first === 0 && styles.closed)}>
        {pages.slice(first, last + 1).map((sheet, offset) => (
          <Page key={first + offset} sheet={sheet} number={first + offset + 1} mode="preview" onImageError={onImageError} />
        ))}
      </div>
      <div className={styles.pager}>
        <IconButton icon={IconChevronLeft} label={t('admin.yearbook.previous')} isDisabled={first === 0}
          onPress={() => setPosition(first - 1)} />
        <span aria-live="polite" aria-atomic="true">
          {pair ? t('admin.yearbook.spread', { first: first + 1, last: last + 1, total })
            : t('admin.yearbook.page', { page: first + 1, total })}
        </span>
        <IconButton icon={IconChevronRight} label={t('admin.yearbook.next')} isDisabled={last === total - 1}
          onPress={() => setPosition(last + 1)} />
      </div>
    </>
  )
}

export function PrintOutput({ pages, printing, ref }: { pages: Sheet[] | null; printing: boolean; ref: Ref<HTMLDivElement> }) {
  const { t } = useI18n()
  return createPortal(
    <div className={styles.output}>
      <p>{t('admin.yearbook.directPrint')}</p>
      {pages && (
        <div className={styles.printPages} ref={ref} data-printing={printing || undefined}>
          {pages.map((sheet, index) => <Page key={index} mode="print" sheet={sheet} number={index + 1} />)}
        </div>
      )}
    </div>,
    document.body,
  )
}
