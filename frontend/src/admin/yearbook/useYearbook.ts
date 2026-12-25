import { replaceEqualDeep, useQueries, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { api, isApiError } from '../../api/client'
import { EMPTY_FILTERS, fetchTimeline, qk, useAppearance, useChildren, useTimeline } from '../../api/queries'
import type { ChildOut, EventOut, TimelineEventOut } from '../../api/schema.gen'
import { useToday } from '../../utils/useToday'
import { eligibleEvents } from '../annualEvents'
import { coverOf, createBookQueue, type Book } from './yearbook'

function loadEvent(id: number, signal: AbortSignal) {
  return api.get<EventOut>(`/api/events/${id}`, { signal })
}

function missing(error: unknown) {
  return isApiError(error) && error.status === 404
}

function namesOf(children: ChildOut[], ids: number[]) {
  return children.filter((child) => ids.includes(child.id)).map((child) => child.name).join(' & ')
}

function collectDetails(queries: UseQueryResult<EventOut>[]) {
  return {
    events: queries.flatMap(({ data }) => data ? [data] : []),
    loading: queries.some((query) => query.isFetching || query.isPending),
    gone: queries.flatMap((query, index) => missing(query.error) ? [index] : []),
    failed: queries.flatMap((query, index) => query.isError ? [index] : []),
  }
}

export function useYearbook() {
  const client = useQueryClient()
  const [run] = useState(createBookQueue)
  const children = useChildren()
  const appearance = useAppearance()
  const currentYear = useToday().slice(0, 4)
  const [year, setYear] = useState(currentYear)
  const [childIds, setChildIds] = useState<number[]>([])
  const [selection, setSelection] = useState<ReadonlySet<number>>(new Set())
  const [dates, setDates] = useState(true)
  const [notes, setNotes] = useState(false)
  const [locations, setLocations] = useState(false)
  const [notice, setNotice] = useState<'changed' | 'removed' | 'printError' | null>(null)
  const [imageError, setImageError] = useState<number | null>(null)
  const eventYears = (appearance.data?.event_years ?? []).map((y) => String(y).padStart(4, '0'))
  const years = new Set([currentYear, year, ...eventYears])
  const filters = { ...EMPTY_FILTERS, from: `${year}-01-01`, to: `${year}-12-31` }
  const timeline = useTimeline('all', filters, { enabled: childIds.length > 0 })
  // The timeline normally keeps the previous result while switching filters. Never offer last year's rows.
  const rows = timeline.isPlaceholderData ? undefined : timeline.data?.events
  const eligible = useMemo(() => eligibleEvents(rows ?? [], childIds), [rows, childIds])
  const selected = useMemo(() => eligible.filter((event) => selection.has(event.id)), [eligible, selection])
  // The family timeline already contains everything we print for a text-only milestone by default.
  const needsDetail = (row: TimelineEventOut) => notes || locations || row.image_count > 0 || row.cover !== null
  const requested = selected.filter(needsDetail)
  const { refetch } = timeline
  const details = useQueries({
    queries: requested.map(({ id }) => ({
      queryKey: qk.event(id),
      queryFn: ({ signal }: { signal: AbortSignal }) => run(signal, async () => {
        try {
          return await loadEvent(id, signal)
        } catch (error) {
          if (missing(error) && !signal.aborted) void refetch({ cancelRefetch: false })
          throw error
        }
      }),
    })),
    combine: collectDetails,
  })
  if (rows && (details.gone.length || selected.length !== selection.size)) {
    const remaining = new Set(selected.map(({ id }) => id))
    for (const index of details.gone) remaining.delete(requested[index].id)
    setSelection(remaining)
    setNotice('removed')
  }

  const names = namesOf(children.data ?? [], childIds)
  const failed = details.failed.length ? requested[details.failed[0]] : selected.find((event) => event.id === imageError)
  const loadError = children.isError || appearance.isError || timeline.isError
  const ready = selected.length > 0 && !loadError && !failed && !timeline.isFetching && !children.isFetching &&
    !details.loading && details.events.length === requested.length
  const book = useMemo<Book | null>(() => {
    if (!ready) return null
    const byId = new Map(details.events.map((event) => [event.id, event]))
    const entries = selected.map(({ id, title, date }) => {
      const detail = byId.get(id)
      return {
        id, title, date: dates ? date : null,
        image: detail && coverOf(detail),
        notes: notes && detail ? detail.notes : '',
        location: locations && detail ? detail.location : null,
      }
    })
    return { year, names, entries }
  }, [ready, year, names, selected, details.events, dates, notes, locations])

  function choose(ids: ReadonlySet<number>) {
    setSelection(ids)
    setNotice(null)
    if (imageError !== null && !ids.has(imageError)) setImageError(null)
  }

  function changeFilters(nextYear: string, ids: number[]) {
    if (nextYear === year && ids === childIds) return
    const kept = nextYear === year ? eligibleEvents(selected, ids) : []
    choose(new Set(kept.map(({ id }) => id)))
    setYear(nextYear)
    setChildIds(ids)
    setNotes(false)
    setLocations(false)
  }

  function retry() {
    if (children.isError) void children.refetch()
    if (appearance.isError) void appearance.refetch()
    if (timeline.isError) void refetch()
    for (const index of details.failed) void client.invalidateQueries({ queryKey: qk.event(requested[index].id) })
    setImageError(null)
    setNotice(null)
  }

  async function verify(signal: AbortSignal): Promise<'removed' | 'changed' | null> {
    // Read independently of the preview cache: a refetch of that cache must still invalidate this attempt.
    const [fresh, people] = await Promise.all([
      fetchTimeline('all', filters, signal),
      api.get<ChildOut[]>('/api/children', { signal }),
    ])
    signal.throwIfAborted()
    const candidates = eligibleEvents(fresh.events, childIds).filter(({ id }) => selection.has(id))
    const checks = candidates.filter(needsDetail)
    const updates = await Promise.all(checks.map(({ id }) => run(signal, async () => {
      try {
        return await loadEvent(id, signal)
      } catch (error) {
        if (missing(error)) return null
        throw error
      }
    })))
    signal.throwIfAborted()
    if (namesOf(people, childIds) === names && replaceEqualDeep(selected, candidates) === selected &&
        replaceEqualDeep(details.events, updates) === details.events) return null

    client.setQueryData(qk.timeline('all', filters), fresh)
    client.setQueryData(qk.children, people)
    const remaining = new Set(candidates.map(({ id }) => id))
    updates.forEach((event, index) => {
      if (event) client.setQueryData(qk.event(event.id), event)
      else remaining.delete(checks[index].id)
    })
    if (updates.includes(null)) void refetch()
    if (remaining.size === selection.size) return 'changed'
    choose(remaining)
    return 'removed'
  }

  return {
    children: children.data ?? [], year, years: [...years].toSorted((a, b) => b.localeCompare(a)), childIds, changeFilters,
    eligible, selected, selection, choose, dates, setDates, notes, setNotes, locations, setLocations,
    book, run, verify, notice, setNotice, loadError, failed, imageError, setImageError, retry,
    loading: timeline.isFetching, loaded: selected.length - requested.length + details.events.length,
  }
}
