import type { TimelineEventOut } from '../api/schema.gen'

type AnnualEvent = Pick<TimelineEventOut, 'id' | 'child_ids' | 'date' | 'day_order' | 'created_at'>

/** Match any selected child, once per event. Going oldest first must not reverse the order within a day. */
export function eligibleEvents<T extends AnnualEvent>(events: readonly T[], childIds: readonly number[]): T[] {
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
