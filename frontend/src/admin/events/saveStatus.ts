import { isISODate } from '../../utils/dates'
import { canRetryUpload, isPendingUpload, type DraftImage, type EventFormValues } from './eventForm'

/** Fields without which a milestone cannot be saved, in the order of the form. */
const REQUIRED_FIELDS = ['title', 'date', 'children', 'categories'] as const
export type RequiredField = (typeof REQUIRED_FIELDS)[number]

/** What the files of the editor are waiting for; null when they need nothing. */
export type UploadsStatus =
  /** `retryKeys`: those worth trying again as they are (the others have to go). */
  | { kind: 'failed'; count: number; retryKeys: string[] }
  | { kind: 'uploading'; current: number; total: number }

/** What the form needs before it can be saved, or that it can be. */
export type FormStatus =
  | { kind: 'missing'; fields: RequiredField[] }
  /** Complete, with videos that the server is still converting: saving does not have to wait. */
  | { kind: 'processing'; count: number }
  | { kind: 'ready' | 'unsaved' | 'saved' }

/**
 * Failed files first, because they wait for the user; otherwise how many of the files chosen in
 * this visit are on their way.
 */
export function uploadsStatus(images: readonly DraftImage[]): UploadsStatus | null {
  const failed = images.filter((image) => image.status === 'error')
  if (failed.length > 0) {
    const retryKeys = failed.filter((image) => image.file !== null && canRetryUpload(image.error)).map((image) => image.key)
    return { kind: 'failed', count: failed.length, retryKeys }
  }
  const pending = images.filter(isPendingUpload).length
  if (pending === 0) return null
  const total = images.filter((image) => image.file !== null).length
  return { kind: 'uploading', current: total - pending + 1, total }
}

function missingFields(values: EventFormValues): RequiredField[] {
  const empty: Record<RequiredField, boolean> = {
    title: !values.title.trim(),
    date: !values.date || !isISODate(values.date),
    children: values.childIds.length === 0,
    categories: values.categoryIds.length === 0,
  }
  return REQUIRED_FIELDS.filter((field) => empty[field])
}

/** Null while a complete form still waits for its files (`uploadsStatus` says what for). */
export function formStatus(
  values: EventFormValues,
  images: readonly DraftImage[],
  { isEdit, isDirty }: { isEdit: boolean; isDirty: boolean },
): FormStatus | null {
  if (isEdit && !isDirty) return { kind: 'saved' }
  const fields = missingFields(values)
  if (fields.length > 0) return { kind: 'missing', fields }
  if (uploadsStatus(images)) return null
  const processing = images.filter((image) => image.status === 'processing').length
  if (processing > 0) return { kind: 'processing', count: processing }
  return { kind: isEdit ? 'unsaved' : 'ready' }
}
