import { IconBook, IconPrinter } from '@tabler/icons-react'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { api } from '../../api/client'
import { qk, useChildren } from '../../api/queries'
import type { EventOut, TimelineOut } from '../../api/schema.gen'
import { Button } from '../../components/Button'
import { ChipMultiSelect } from '../../components/ChipMultiSelect'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { PageHeader } from '../../components/PageHeader'
import { useI18n } from '../../i18n'
import { useDocumentTitle } from '../../utils/useDocumentTitle'
import { useToday } from '../../utils/useToday'
import { eligibleEvents } from './yearbook'
import styles from './YearbookPage.module.css'

function timelineForYear(year: string, signal?: AbortSignal) {
  return api.get<TimelineOut>('/api/timeline', {
    params: { date_from: `${year}-01-01`, date_to: `${year}-12-31` },
    signal,
  })
}

function eventDetail(id: number, signal?: AbortSignal) {
  return api.get<EventOut>(`/api/events/${id}`, { signal })
}

function loadImage(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.addEventListener('load', () => resolve(), { once: true })
    image.addEventListener('error', () => reject(new Error('image')), { once: true })
    image.src = url
  })
}

export function YearbookPage() {
  const { t, formatDate } = useI18n()
  const client = useQueryClient()
  const children = useChildren()
  const today = useToday()
  const [year, setYear] = useState(() => today.slice(0, 4))
  const [childIds, setChildIds] = useState<number[]>([])
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [dates, setDates] = useState(true)
  const [notes, setNotes] = useState(false)
  const [locations, setLocations] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [printError, setPrintError] = useState<'changed' | 'imageError' | 'loadError' | null>(null)
  const validYear = /^\d{4}$/.test(year) && Number(year) > 0
  const timeline = useQuery({
    queryKey: ['yearbook', 'timeline', year],
    queryFn: ({ signal }) => timelineForYear(year, signal),
    enabled: validYear && childIds.length > 0,
  })
  const eligible = eligibleEvents(timeline.data?.events ?? [], childIds)
  const selected = eligible.filter((event) => selectedIds.includes(event.id))
  const details = useQueries({
    queries: selected.map((event) => ({
      queryKey: qk.event(event.id),
      queryFn: ({ signal }: { signal: AbortSignal }) => eventDetail(event.id, signal),
    })),
  })
  const books = details.flatMap((query) => query.data ? [query.data] : [])
  const loading = timeline.isFetching || details.some((query) => query.isFetching)
  const failed = children.isError || timeline.isError || details.some((query) => query.isError)
  const ready = selected.length > 0 && books.length === selected.length && !loading && !failed
  const names = (children.data ?? []).filter((child) => childIds.includes(child.id)).map((child) => child.name).join(' & ')
  const signature = JSON.stringify({ year, childIds, selected, books, dates, notes, locations, names, ready })
  const latestSignature = useRef(signature)
  const printAttempt = useRef(0)
  useEffect(() => {
    latestSignature.current = signature
  }, [signature])
  useEffect(() => () => { printAttempt.current += 1 }, [])
  useDocumentTitle(t('admin.nav.yearbook'), t('admin.title'))

  function changeChildren(ids: number[]) {
    setChildIds(ids)
    setSelectedIds([])
    setPrintError(null)
  }

  async function printBook() {
    setPrintError(null)
    const snapshot = signature
    const attempt = printAttempt.current
    let freshTimeline: TimelineOut
    let freshBooks: EventOut[]
    try {
      freshTimeline = await timelineForYear(year)
      freshBooks = await Promise.all(selected.map((event) => eventDetail(event.id)))
    } catch {
      if (printAttempt.current !== attempt) return
      void client.invalidateQueries({ queryKey: ['yearbook', 'timeline', year] })
      setConfirmOpen(false)
      setPrintError('loadError')
      return
    }
    if (printAttempt.current !== attempt) return
    const freshEligible = eligibleEvents(freshTimeline.events, childIds)
    const freshSelected = freshEligible.filter((event) => selectedIds.includes(event.id))
    if (latestSignature.current !== snapshot || JSON.stringify(freshSelected) !== JSON.stringify(selected) ||
        JSON.stringify(freshBooks) !== JSON.stringify(books)) {
      client.setQueryData(['yearbook', 'timeline', year], freshTimeline)
      freshBooks.forEach((event) => client.setQueryData(qk.event(event.id), event))
      setConfirmOpen(false)
      setPrintError('changed')
      return
    }
    try {
      await Promise.all(freshBooks.flatMap((event) => {
        const cover = event.images.find((image) => image.id === event.cover_image_id)
        return cover ? [loadImage(cover.display_url)] : []
      }))
    } catch {
      if (printAttempt.current !== attempt) return
      setConfirmOpen(false)
      setPrintError('imageError')
      return
    }
    if (printAttempt.current !== attempt) return
    if (latestSignature.current !== snapshot) {
      setConfirmOpen(false)
      setPrintError('changed')
      return
    }
    flushSync(() => setConfirmOpen(false))
    window.print()
  }

  return (
    <div className={styles.root}>
      <div className={styles.controls}>
        <PageHeader icon={IconBook} title={t('admin.nav.yearbook')} description={t('admin.yearbook.description')} />
        <div className={styles.filters}>
          <label className={styles.year}>
            {t('admin.yearbook.year')}
            <input type="number" min="1" max="9999" value={year} onChange={(event) => {
              setYear(event.target.value)
              setSelectedIds([])
              setPrintError(null)
            }} />
          </label>
          <ChipMultiSelect
            label={t('admin.yearbook.children')}
            options={(children.data ?? []).map((child) => ({ id: child.id, label: child.name, image: child.avatar }))}
            value={childIds}
            onChange={changeChildren}
            isRequired
          />
        </div>
        {childIds.length === 0 && <p>{t('admin.yearbook.chooseChildren')}</p>}
        {failed && (
          <div role="alert">
            <p>{t('admin.yearbook.loadError')}</p>
            <Button onPress={() => {
              if (children.isError) void children.refetch()
              if (timeline.isError) void timeline.refetch()
              details.filter((query) => query.isError).forEach((query) => void query.refetch())
            }}>{t('common.retry')}</Button>
          </div>
        )}
        {printError && <p role="alert">{t(`admin.yearbook.${printError}`)}</p>}
        {childIds.length > 0 && validYear && !failed && (
          <section aria-label={t('admin.yearbook.milestones')}>
            <div className={styles.sectionHeader}>
              <h2>{t('admin.yearbook.milestones')}</h2>
              <Button size="sm" isDisabled={eligible.length === 0 || loading} onPress={() => setSelectedIds(eligible.map((event) => event.id))}>
                {t('admin.yearbook.selectAll')}
              </Button>
              <Button size="sm" isDisabled={selected.length === 0} onPress={() => setSelectedIds([])}>
                {t('admin.yearbook.clear')}
              </Button>
            </div>
            {timeline.isFetching ? <p>{t('admin.yearbook.loading')}</p> : eligible.length === 0 ? <p>{t('admin.yearbook.noMilestones')}</p> : (
              <ul className={styles.eventList}>
                {eligible.map((event) => (
                  <li key={event.id}>
                    <label className={styles.event}>
                      <input type="checkbox" checked={selectedIds.includes(event.id)} onChange={(change) => {
                        setSelectedIds((ids) => change.target.checked ? [...ids, event.id] : ids.filter((id) => id !== event.id))
                      }} />
                      <span>{event.title}<small>{formatDate(event.date, 'medium')}</small></span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        <p aria-live="polite">{t('admin.yearbook.selected', { count: selected.length })}</p>
        <div className={styles.options}>
          <label><input type="checkbox" checked={dates} onChange={(event) => setDates(event.target.checked)} /> {t('admin.yearbook.dates')}</label>
          <label><input type="checkbox" checked={notes} onChange={(event) => setNotes(event.target.checked)} /> {t('admin.yearbook.notes')}</label>
          <label><input type="checkbox" checked={locations} onChange={(event) => setLocations(event.target.checked)} /> {t('admin.yearbook.locations')}</label>
        </div>
        <Button variant="primary" icon={IconPrinter} isDisabled={!ready} onPress={() => setConfirmOpen(true)}>
          {t('admin.yearbook.print')}
        </Button>
      </div>

      <section aria-label={t('admin.yearbook.preview')} className={styles.preview}>
        {selected.length === 0 ? <p>{t('admin.yearbook.empty')}</p> : !ready ? <p>{t('admin.yearbook.loading')}</p> : (
          <div className={styles.book}>
            <article className={styles.cover}>
              <p>{names}</p>
              <h1>{t('admin.yearbook.cover', { year })}</h1>
            </article>
            {books.map((event) => {
              const cover = event.images.find((image) => image.id === event.cover_image_id)
              return (
                <article key={event.id} className={styles.page}>
                  <h2>{event.title}</h2>
                  {dates && <time dateTime={event.date}>{formatDate(event.date, 'long')}</time>}
                  {cover && <img src={cover.display_url} alt="" />}
                  {notes && event.notes && <p className={styles.notes}>{event.notes}</p>}
                  {locations && event.location && <p>{event.location}</p>}
                </article>
              )
            })}
          </div>
        )}
      </section>
      <ConfirmDialog isOpen={confirmOpen} onOpenChange={(open) => {
        if (!open) printAttempt.current += 1
        setConfirmOpen(open)
      }} tone="primary"
        title={t('admin.yearbook.warningTitle')} confirmLabel={t('admin.yearbook.confirm')} onConfirm={printBook}>
        {t('admin.yearbook.warning')}
      </ConfirmDialog>
    </div>
  )
}
