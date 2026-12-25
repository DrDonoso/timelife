import type { TimelineEventOut } from '../../api/schema.gen'

/** Match any selected child, once per event, in timeline order from earliest to latest. */
export function eligibleEvents(events: readonly TimelineEventOut[], childIds: readonly number[]): TimelineEventOut[] {
  const children = new Set(childIds)
  const seen = new Set<number>()
  return events
    .filter((event) => {
      if (seen.has(event.id) || !event.child_ids.some((id) => children.has(id))) return false
      seen.add(event.id)
      return true
    })
    .toSorted((a, b) => a.date.localeCompare(b.date) || a.day_order - b.day_order ||
      b.created_at.localeCompare(a.created_at) || b.id - a.id)
}
