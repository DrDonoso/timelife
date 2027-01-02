import { describe, expect, it } from 'vitest'
import type { DraftImage, EventFormValues, ImageStatus } from './eventForm'
import { formStatus, uploadsStatus } from './saveStatus'

const COMPLETE: EventFormValues = { title: 'Gatea', date: '2026-03-12', childIds: [1], categoryIds: [2], location: '', notes: '' }
const EMPTY: EventFormValues = { title: ' ', date: null, childIds: [], categoryIds: [], location: '', notes: '' }

/** A file chosen in this visit, or (`saved`) one the milestone already had. */
function image(key: string, status: ImageStatus, { error = null, saved = false }: { error?: string | null; saved?: boolean } = {}): DraftImage {
  return {
    key,
    id: null,
    name: key,
    renamed: false,
    kind: 'image',
    image: null,
    file: saved ? null : new File(['x'], `${key}.jpg`),
    motionFile: null,
    live: true,
    previewUrl: null,
    status,
    progress: 0,
    error,
    crop: null,
  }
}

describe('uploadsStatus', () => {
  it('counts the files of this visit, whatever the milestone already had', () => {
    const saved = image('antes', 'done', { saved: true })
    expect(uploadsStatus([saved])).toBeNull()
    expect(uploadsStatus([saved, image('a', 'uploading'), image('b', 'queued')])).toEqual({ kind: 'uploading', current: 1, total: 2 })
    expect(uploadsStatus([saved, image('a', 'processing'), image('b', 'busy')])).toEqual({ kind: 'uploading', current: 2, total: 2 })
    expect(uploadsStatus([saved, image('a', 'processing'), image('b', 'done')])).toBeNull()
  })

  it('puts the failed files first, with those worth trying again', () => {
    const images = [
      image('red', 'error', { error: 'network' }),
      image('pdf', 'error', { error: 'unsupported_media' }),
      // Converted on the server in an earlier visit: there is no file here to send again.
      image('antiguo', 'error', { error: 'network', saved: true }),
      image('a', 'uploading'),
    ]
    expect(uploadsStatus(images)).toEqual({ kind: 'failed', count: 3, retryKeys: ['red'] })
  })
})

describe('formStatus', () => {
  const create = { isEdit: false, isDirty: true }
  const edit = { isEdit: true, isDirty: true }

  it('lists what is missing in the order of the form', () => {
    expect(formStatus(EMPTY, [], create)).toEqual({ kind: 'missing', fields: ['title', 'date', 'children', 'categories'] })
    expect(formStatus({ ...COMPLETE, categoryIds: [] }, [image('a', 'uploading')], edit)).toEqual({ kind: 'missing', fields: ['categories'] })
  })

  it('says it can be saved only when nothing is left to wait for', () => {
    expect(formStatus(COMPLETE, [image('a', 'uploading')], create)).toBeNull()
    expect(formStatus(COMPLETE, [image('a', 'error', { error: 'network' })], create)).toBeNull()
    // A video being converted does not hold the milestone back.
    expect(formStatus(COMPLETE, [image('a', 'processing'), image('b', 'done')], create)).toEqual({ kind: 'processing', count: 1 })
    expect(formStatus(COMPLETE, [], create)).toEqual({ kind: 'ready' })
    expect(formStatus(COMPLETE, [], edit)).toEqual({ kind: 'unsaved' })
    expect(formStatus(COMPLETE, [image('a', 'processing', { saved: true })], { isEdit: true, isDirty: false })).toEqual({ kind: 'saved' })
  })
})
