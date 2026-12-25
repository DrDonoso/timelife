import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { TimelineEventOut } from '../../api/schema.gen'
import { ADMIN_SESSION, mockSignedIn, renderApp, VIEWER_SESSION } from '../../utils/test-utils'
import { deferred, eventOut, imageOut, videoOut } from '../events/testing'
import { eligibleEvents } from './yearbook'

function milestone(id: number, overrides: Partial<TimelineEventOut> = {}): TimelineEventOut {
  return {
    id, title: `Milestone ${id}`, date: '2026-03-12', day_order: 0,
    category_ids: [], child_ids: [1], cover: null, image_count: 0,
    created_at: '2026-03-12T10:00:00Z', ...overrides,
  }
}

describe('yearbook', () => {
  it('filters by any child, removes duplicates and keeps chronological and same-day order', () => {
    const shared = milestone(1, { child_ids: [1, 2], day_order: 1 })
    expect(eligibleEvents([
      shared, milestone(2, { date: '2026-01-01' }), milestone(3, { child_ids: [2], day_order: 0 }), shared,
    ], [1, 2]).map((event) => event.id)).toEqual([2, 3, 1])
    expect(eligibleEvents([shared, milestone(3, { child_ids: [2] })], [1]).map((event) => event.id)).toEqual([1])
    expect(eligibleEvents([shared], [])).toEqual([])
  })

  it('starts empty, selects all, previews only covers and keeps private details off until opted in', async () => {
    const user = userEvent.setup()
    const first = milestone(1, { title: 'A shared day', child_ids: [1, 2] })
    const second = milestone(2, { title: 'A quiet day', child_ids: [1], date: '2026-04-01' })
    const cover = videoOut('cover')
    const details = eventOut({ id: 1, title: first.title, images: [imageOut('other'), cover], cover_image_id: cover.id })
    const textOnly = eventOut({ id: 2, title: second.title, date: second.date, images: [], cover_image_id: null })
    const fetchMock = mockSignedIn(ADMIN_SESSION, {
      'GET /api/timeline': { child_id: null, total: 2, events: [second, first], suggestions: [] },
      'GET /api/events/1': details,
      'GET /api/events/2': textOnly,
    })
    renderApp('/admin/yearbook')
    expect(await screen.findByText('Elige al menos un niño para ver sus hitos.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Imprimir o guardar PDF' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Ana' }))
    await screen.findByText('A shared day')
    const timelineRequest = fetchMock.mock.calls.find(([input]) => String(input).startsWith('/api/timeline?'))
    expect(String(timelineRequest?.[0])).toContain('date_from=')
    expect(screen.getByText('0 hitos elegidos')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Seleccionar todos' }))
    const preview = screen.getByRole('region', { name: 'Vista previa del libro' })
    await waitFor(() => expect(within(preview).getByText('A shared day')).toBeInTheDocument())
    expect(within(preview).getByText('A quiet day')).toBeInTheDocument()
    expect(preview.querySelector('img')).toHaveAttribute('src', '/api/media/cover/display')
    expect(preview.querySelectorAll('img')).toHaveLength(1)
    expect(within(preview).queryByText(details.notes)).not.toBeInTheDocument()
    expect(within(preview).queryByText('Casa')).not.toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: 'Incluir notas' }))
    await user.click(screen.getByRole('checkbox', { name: 'Incluir lugares' }))
    expect(within(preview).getAllByText(details.notes)).toHaveLength(2)
    expect(within(preview).getAllByText('Casa')).toHaveLength(2)
    await user.click(screen.getByRole('checkbox', { name: /A quiet day/ }))
    expect(screen.getByText('1 hito elegido')).toBeInTheDocument()
    expect(within(preview).queryByText('A quiet day')).not.toBeInTheDocument()
    const year = screen.getByRole('spinbutton', { name: 'Año' })
    await user.clear(year)
    await user.type(year, '2024')
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) =>
      String(input).includes('date_from=2024-01-01') && String(input).includes('date_to=2024-12-31'),
    )).toBe(true))
    expect(screen.getByText('0 hitos elegidos')).toBeInTheDocument()
  })

  it('warns before printing and keeps the selection on cancellation', async () => {
    const user = userEvent.setup()
    mockSignedIn(ADMIN_SESSION, {
      'GET /api/timeline': { child_id: null, total: 1, events: [milestone(1)], suggestions: [] },
      'GET /api/events/1': eventOut({ id: 1, title: 'Milestone 1', images: [], cover_image_id: null }),
    })
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    renderApp('/admin/yearbook')
    await user.click(await screen.findByRole('button', { name: 'Ana' }))
    await user.click(await screen.findByRole('checkbox', { name: /Milestone 1/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Imprimir o guardar PDF' })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: 'Imprimir o guardar PDF' }))
    expect(await screen.findByText(/fuera de los controles de acceso/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(print).not.toHaveBeenCalled()
    expect(screen.getByText('1 hito elegido')).toBeInTheDocument()
    print.mockRestore()
  })

  it('does not expose the admin yearbook route to viewers', async () => {
    mockSignedIn(VIEWER_SESSION)
    const { router } = renderApp('/admin/yearbook')
    await waitFor(() => expect(router.state.location.pathname).not.toBe('/admin/yearbook'))
    expect(screen.queryByRole('button', { name: 'Imprimir o guardar PDF' })).not.toBeInTheDocument()
  })

  it('refuses to print when a selected milestone has changed since the preview', async () => {
    const user = userEvent.setup()
    const original = eventOut({ id: 1, title: 'Milestone 1', images: [], cover_image_id: null })
    let reads = 0
    mockSignedIn(ADMIN_SESSION, {
      'GET /api/timeline': { child_id: null, total: 1, events: [milestone(1)], suggestions: [] },
      'GET /api/events/1': () => (++reads === 1 ? original : { ...original, notes: 'Changed', version: 4 }),
    })
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    renderApp('/admin/yearbook')
    await user.click(await screen.findByRole('button', { name: 'Ana' }))
    await user.click(await screen.findByRole('checkbox', { name: /Milestone 1/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Imprimir o guardar PDF' })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: 'Imprimir o guardar PDF' }))
    await user.click(await screen.findByRole('button', { name: 'Continuar a impresión' }))
    expect(await screen.findByText('Los recuerdos han cambiado. Revisa la selección antes de imprimir.')).toBeInTheDocument()
    expect(print).not.toHaveBeenCalled()
    print.mockRestore()
  })

  it('does not open print after the warning is dismissed during revalidation', async () => {
    const user = userEvent.setup()
    const response = { child_id: null, total: 1, events: [milestone(1)], suggestions: [] }
    const pending = deferred<typeof response>()
    let reads = 0
    mockSignedIn(ADMIN_SESSION, {
      'GET /api/timeline': () => (++reads === 1 ? response : pending.promise),
      'GET /api/events/1': eventOut({ id: 1, title: 'Milestone 1', images: [], cover_image_id: null }),
    })
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    renderApp('/admin/yearbook')
    await user.click(await screen.findByRole('button', { name: 'Ana' }))
    await user.click(await screen.findByRole('checkbox', { name: /Milestone 1/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Imprimir o guardar PDF' })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: 'Imprimir o guardar PDF' }))
    await user.click(await screen.findByRole('button', { name: 'Continuar a impresión' }))
    await user.keyboard('{Escape}')
    await act(async () => { pending.resolve(response); await pending.promise })
    expect(print).not.toHaveBeenCalled()
    print.mockRestore()
  })

  it('does not print while a background refresh hides the preview', async () => {
    const user = userEvent.setup()
    const response = { child_id: null, total: 1, events: [milestone(1)], suggestions: [] }
    const validating = deferred<typeof response>()
    const refreshing = deferred<typeof response>()
    let reads = 0
    mockSignedIn(ADMIN_SESSION, {
      'GET /api/timeline': () => {
        reads += 1
        return reads === 1 ? response : reads === 2 ? validating.promise : refreshing.promise
      },
      'GET /api/events/1': eventOut({ id: 1, title: 'Milestone 1', images: [], cover_image_id: null }),
    })
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    const { queryClient } = renderApp('/admin/yearbook')
    await user.click(await screen.findByRole('button', { name: 'Ana' }))
    await user.click(await screen.findByRole('checkbox', { name: /Milestone 1/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Imprimir o guardar PDF' })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: 'Imprimir o guardar PDF' }))
    await user.click(await screen.findByRole('button', { name: 'Continuar a impresión' }))
    await act(async () => { void queryClient.invalidateQueries({ queryKey: ['yearbook', 'timeline'] }) })
    await waitFor(() => expect(reads).toBe(3))
    await act(async () => { validating.resolve(response); await validating.promise })
    expect(await screen.findByText('Los recuerdos han cambiado. Revisa la selección antes de imprimir.')).toBeInTheDocument()
    expect(print).not.toHaveBeenCalled()
    await act(async () => { refreshing.resolve(response); await refreshing.promise })
    print.mockRestore()
  })
})
