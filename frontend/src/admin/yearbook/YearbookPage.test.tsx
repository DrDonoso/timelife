import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { invalidateEventQueries } from '../../api/queries'
import type { TimelineEventOut } from '../../api/schema.gen'
import { ADMIN_SESSION, mockSignedIn, renderApp, reply, VIEWER_SESSION } from '../../utils/test-utils'
import { eligibleEvents } from '../annualEvents'
import { deferred, eventOut, imageOut, videoOut } from '../events/testing'
import { fittingText } from './yearbook'

function milestone(id: number, overrides: Partial<TimelineEventOut> = {}): TimelineEventOut {
  return {
    id, title: `Milestone ${id}`, date: '2026-03-12', day_order: 0,
    category_ids: [], child_ids: [1], cover: null, image_count: 0,
    created_at: '2026-03-12T10:00:00Z', ...overrides,
  }
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const printButton = () => button('Imprimir o guardar PDF')
const preview = () => screen.getByRole('region', { name: 'Vista previa del libro' })

async function openChoices(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => expect(button('Elegir hitos')).toBeEnabled())
  await user.click(button('Elegir hitos'))
  return within(await screen.findByRole('dialog', { name: 'Hitos disponibles' }))
}

async function chooseFirst(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Ana' }))
  const choices = await openChoices(user)
  await user.click(choices.getByRole('checkbox', { name: /Milestone 1/ }))
  await user.click(button('Listo'))
  await waitFor(() => expect(printButton()).toBeEnabled())
}

describe('yearbook', () => {
  beforeAll(async () => { await import('./YearbookPage') })
  beforeEach(() => { vi.stubGlobal('innerWidth', 1280) })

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
    const first = milestone(1, { title: 'A shared day', child_ids: [1, 2], image_count: 2 })
    const second = milestone(2, { title: 'A quiet day', child_ids: [1], date: '2026-04-01' })
    const cover = videoOut('cover')
    const details = eventOut({ id: 1, title: first.title, images: [imageOut('other'), cover], cover_image_id: cover.id })
    const textOnly = eventOut({ id: 2, title: second.title, date: second.date, images: [], cover_image_id: null })
    const fetchMock = mockSignedIn(ADMIN_SESSION, {
      'GET /api/appearance': { event_years: [2024] },
      'GET /api/timeline': { child_id: null, total: 2, events: [second, first], suggestions: [] },
      'GET /api/events/1': details,
      'GET /api/events/2': textOnly,
    })
    renderApp('/admin/yearbook')
    expect(await screen.findByText('Elige al menos un niño para ver sus hitos.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Imprimir o guardar PDF' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Ana' }))
    const choices = await openChoices(user)
    expect(choices.getByText('A shared day')).toBeInTheDocument()
    const timelineRequest = fetchMock.mock.calls.find(([input]) => String(input).startsWith('/api/timeline?'))
    expect(String(timelineRequest?.[0])).toContain('date_from=')
    expect(choices.getByText('0 hitos elegidos')).toBeInTheDocument()
    await user.click(button('Seleccionar todos'))
    await user.click(button('Listo'))
    const book = within(preview())
    expect(await book.findByText('Página 1 de 3')).toBeInTheDocument()
    await user.click(button('Página siguiente'))
    expect(book.getByText('Páginas 2 y 3 de 3')).toBeInTheDocument()
    expect(book.getAllByRole('heading').map((node) => node.textContent)).toEqual(['A shared day', 'A quiet day'])
    expect(preview().querySelector('img')).toHaveAttribute('src', '/api/media/cover/display')
    expect(preview().querySelectorAll('img')).toHaveLength(1)
    expect(book.queryByText(details.notes)).not.toBeInTheDocument()
    expect(book.queryByText('Casa')).not.toBeInTheDocument()
    await user.click(screen.getByRole('switch', { name: 'Incluir notas' }))
    await user.click(screen.getByRole('switch', { name: 'Incluir lugares' }))
    expect(await book.findAllByText(details.notes)).toHaveLength(2)
    expect(book.getAllByText('Casa')).toHaveLength(2)
    const edit = await openChoices(user)
    await user.click(edit.getByRole('checkbox', { name: /A quiet day/ }))
    await user.click(button('Listo'))
    expect(screen.getByText('1 hito elegido')).toBeInTheDocument()
    expect(book.queryByText('A quiet day')).not.toBeInTheDocument()
    await user.click(button(/Año/))
    await user.click(await screen.findByRole('option', { name: '2024' }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) =>
      String(input).includes('date_from=2024-01-01') && String(input).includes('date_to=2024-12-31'),
    )).toBe(true))
    expect(screen.getByText('0 hitos elegidos')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Incluir notas' })).not.toBeChecked()
    expect(screen.getByRole('switch', { name: 'Incluir lugares' })).not.toBeChecked()
  })

  it('retains only eligible picks when children change, without reviving picks or private options', async () => {
    const user = userEvent.setup()
    const shared = milestone(1, { child_ids: [1, 2] })
    mockSignedIn(ADMIN_SESSION, {
      'GET /api/timeline': { child_id: null, total: 3, events: [shared, milestone(2), milestone(3, { child_ids: [2] })], suggestions: [] },
      'GET /api/events/1': eventOut({ id: 1, child_ids: [1, 2], title: shared.title }),
      'GET /api/events/2': eventOut({ id: 2, title: 'Milestone 2' }),
    })
    renderApp('/admin/yearbook')
    await user.click(await screen.findByRole('button', { name: 'Ana' }))
    await openChoices(user)
    await user.click(button('Seleccionar todos'))
    await user.click(button('Listo'))
    await user.click(screen.getByText('Incluir notas'))
    await user.click(screen.getByText('Incluir lugares'))
    await user.click(button('Leo'))
    expect(screen.getByText('2 hitos elegidos')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Incluir notas' })).not.toBeChecked()
    expect(screen.getByRole('switch', { name: 'Incluir lugares' })).not.toBeChecked()
    await user.click(button('Ana'))
    expect(screen.getByText('1 hito elegido')).toBeInTheDocument()
    await user.click(button('Ana'))
    const choices = await openChoices(user)
    expect(choices.getByRole('checkbox', { name: /Milestone 1/ })).toBeChecked()
    expect(choices.getByRole('checkbox', { name: /Milestone 2/ })).not.toBeChecked()
    expect(choices.getByRole('checkbox', { name: /Milestone 3/ })).not.toBeChecked()
  })

  it('refreshes a missing milestone and keeps the rest editable, including after a timeline invalidation', async () => {
    const user = userEvent.setup()
    let rows = [milestone(1), milestone(2, { image_count: 1 })]
    mockSignedIn(ADMIN_SESSION, {
      'GET /api/timeline': () => ({ child_id: null, total: rows.length, events: rows, suggestions: [] }),
      'GET /api/events/2': () => {
        rows = [milestone(1)]
        return reply(404, { code: 'event_not_found' })
      },
    })
    const { queryClient } = renderApp('/admin/yearbook')
    await user.click(await screen.findByRole('button', { name: 'Ana' }))
    const choices = await openChoices(user)
    await user.click(button('Seleccionar todos'))
    expect(await choices.findByText(/ya no está disponible/)).toBeInTheDocument()
    await waitFor(() => expect(choices.queryByRole('checkbox', { name: /Milestone 2/ })).not.toBeInTheDocument())
    expect(choices.getByRole('checkbox', { name: /Milestone 1/ })).toBeChecked()
    expect(button('Quitar selección')).toBeEnabled()
    await user.click(button('Listo'))
    await waitFor(() => expect(printButton()).toBeEnabled())
    rows = []
    await act(async () => { await invalidateEventQueries(queryClient, 1) })
    expect(await screen.findByText('0 hitos elegidos')).toBeInTheDocument()
    expect(printButton()).toBeDisabled()
  })

  it('keeps selection usable on a failed load or a failed display image, and retries the affected item', async () => {
    const user = userEvent.setup()
    const live = videoOut('live', 'live', { kind: 'image', live: true })
    let reads = 0
    mockSignedIn(ADMIN_SESSION, {
      'GET /api/timeline': { child_id: null, total: 1, events: [milestone(1, { image_count: 1 })], suggestions: [] },
      'GET /api/events/1': () => ++reads === 1 ? reply(503) : eventOut({ id: 1, images: [live], cover_image_id: live.id }),
    })
    renderApp('/admin/yearbook')
    await user.click(await screen.findByRole('button', { name: 'Ana' }))
    const choices = await openChoices(user)
    await user.click(button('Seleccionar todos'))
    expect(await choices.findByText(/No se ha podido cargar «Milestone 1»/)).toBeInTheDocument()
    expect(button('Quitar selección')).toBeEnabled()
    await user.click(button('Reintentar'))
    await user.click(button('Listo'))
    await user.click(await screen.findByRole('button', { name: 'Página siguiente' }))
    const still = preview().querySelector('img')
    expect(still).toHaveAttribute('src', live.display_url)
    expect(preview().querySelector('video')).toBeNull()
    fireEvent.error(still!)
    expect(printButton()).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent(/imagen de «Milestone 1»/)
    await user.click(button('Reintentar'))
    expect(preview().querySelector('img')).toHaveAttribute('src', live.display_url)
    expect(printButton()).toBeEnabled()
    expect(reads).toBe(2)
  })

  it('paginates at a word boundary or wraps an unbroken string without dropping characters', () => {
    expect(fittingText('una palabra larga', (part) => part.length <= 8)).toBe('una ')
    expect(fittingText('ab🌻cd', (part) => part.length <= 3)).toBe('ab')
  })

  it('prints the verified pages in the confirming gesture even when beforeprint arrives later', async () => {
    const user = userEvent.setup()
    const events = Array.from({ length: 100 }, (_, i) => milestone(i + 1))
    const requests = mockSignedIn(ADMIN_SESSION, {
      'GET /api/timeline': { child_id: null, total: events.length, events, suggestions: [] },
    })
    let sheetsAtPrint = 0
    const print = vi.spyOn(window, 'print').mockImplementation(() => {
      sheetsAtPrint = document.querySelectorAll('[data-printing] article').length
    })
    renderApp('/admin/yearbook')
    await user.click(await screen.findByRole('button', { name: 'Ana' }))
    await openChoices(user)
    await user.click(button('Seleccionar todos'))
    await user.click(button('Listo'))
    await user.click(printButton())
    const confirm = await screen.findByRole('button', { name: 'Continuar a impresión' })
    expect(document.querySelector('[data-printing]')).toBeNull()
    fireEvent.click(confirm)
    expect(print).toHaveBeenCalledOnce()
    expect(sheetsAtPrint).toBe(101)
    act(() => { window.dispatchEvent(new Event('beforeprint')) })
    expect(document.querySelectorAll('[data-printing] article')).toHaveLength(101)
    expect(screen.queryByText(/No se ha podido abrir la impresión/)).not.toBeInTheDocument()
    const paths = requests.mock.calls.map(([input]) => String(input))
    expect(paths.filter((path) => path.startsWith('/api/timeline?'))).toHaveLength(2)
    expect(paths.filter((path) => path.startsWith('/api/events/'))).toHaveLength(0)
    act(() => { window.dispatchEvent(new Event('afterprint')) })
    expect(document.querySelector('[data-printing]')).toBeNull()
    expect(screen.getByText('100 hitos elegidos')).toBeInTheDocument()
  })

  it('limits concurrent detail requests and does not start queued requests once selection is cleared', async () => {
    const user = userEvent.setup()
    const pending = deferred<void>()
    const events = Array.from({ length: 12 }, (_, i) => milestone(i + 1, { image_count: 1 }))
    let started = 0
    mockSignedIn(ADMIN_SESSION, {
      'GET /api/timeline': { child_id: null, total: events.length, events, suggestions: [] },
      ...Object.fromEntries(events.map(({ id }) => [`GET /api/events/${id}`, async () => {
        started++
        await pending.promise
        return eventOut({ id })
      }])),
    })
    renderApp('/admin/yearbook')
    await user.click(await screen.findByRole('button', { name: 'Ana' }))
    const choices = await openChoices(user)
    await user.click(button('Seleccionar todos'))
    expect(choices.getByText('Preparando el libro: 0 de 12…')).toBeInTheDocument()
    expect(started).toBe(4)
    await user.click(button('Quitar selección'))
    await act(async () => { pending.resolve(); await pending.promise })
    expect(started).toBe(4)
    expect(choices.getByText('0 hitos elegidos')).toBeInTheDocument()
  })

  it('warns before printing and keeps the selection on cancellation', async () => {
    const user = userEvent.setup()
    mockSignedIn(ADMIN_SESSION, {
      'GET /api/timeline': { child_id: null, total: 1, events: [milestone(1)], suggestions: [] },
      'GET /api/events/1': eventOut({ id: 1, title: 'Milestone 1', images: [], cover_image_id: null }),
    })
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    renderApp('/admin/yearbook')
    await chooseFirst(user)
    await user.click(screen.getByRole('button', { name: 'Imprimir o guardar PDF' }))
    expect(await screen.findByText(/fuera de los controles de acceso/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(print).not.toHaveBeenCalled()
    expect(screen.getByText('1 hito elegido')).toBeInTheDocument()
    print.mockRestore()
  })

  it('discards failed print jobs and revokes the copy on return if afterprint never fires', async () => {
    const user = userEvent.setup()
    mockSignedIn(ADMIN_SESSION, {
      'GET /api/timeline': { child_id: null, total: 1, events: [milestone(1)], suggestions: [] },
    })
    const print = vi.spyOn(window, 'print')
      .mockImplementationOnce(() => { throw new DOMException('Printing blocked') })
      .mockImplementation(() => { window.dispatchEvent(new Event('beforeprint')) })
    renderApp('/admin/yearbook')
    await chooseFirst(user)
    await user.click(printButton())
    await user.click(await screen.findByRole('button', { name: 'Continuar a impresión' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/No se ha podido abrir la impresión/)
    expect(document.querySelector('[data-printing]')).toBeNull()

    await user.click(printButton())
    await user.click(await screen.findByRole('button', { name: 'Continuar a impresión' }))
    expect(print).toHaveBeenCalledTimes(2)
    expect(document.querySelectorAll('[data-printing] article')).toHaveLength(2)
    fireEvent.keyDown(window, { key: 'p', ctrlKey: true })
    act(() => { window.dispatchEvent(new Event('beforeprint')) })
    expect(document.querySelector('[data-printing]')).toBeNull()
    expect(screen.getByText('1 hito elegido')).toBeInTheDocument()
  })

  it('expires the private copy if the browser silently ignores the print request', async () => {
    const user = userEvent.setup()
    mockSignedIn(ADMIN_SESSION, {
      'GET /api/timeline': { child_id: null, total: 1, events: [milestone(1)], suggestions: [] },
    })
    vi.spyOn(window, 'print').mockImplementation(() => {})
    renderApp('/admin/yearbook')
    await chooseFirst(user)
    await user.click(printButton())
    const confirm = await screen.findByRole('button', { name: 'Continuar a impresión' })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    fireEvent.click(confirm)
    expect(document.querySelector('[data-printing]')).not.toBeNull()
    act(() => { vi.advanceTimersByTime(60_000) })
    vi.useRealTimers()
    expect(document.querySelector('[data-printing]')).toBeNull()
    expect(await screen.findByRole('alert')).toHaveTextContent(/No se ha podido abrir la impresión/)
  })

  it('does not expose the admin yearbook route to viewers', async () => {
    mockSignedIn(VIEWER_SESSION)
    const { router } = renderApp('/admin/yearbook')
    await waitFor(() => expect(router.state.location.pathname).not.toBe('/admin/yearbook'))
    expect(screen.queryByRole('button', { name: 'Imprimir o guardar PDF' })).not.toBeInTheDocument()
  })

  it('requires a new review if the preview changes under the privacy warning', async () => {
    const user = userEvent.setup()
    let item = milestone(1)
    mockSignedIn(ADMIN_SESSION, {
      'GET /api/timeline': () => ({ child_id: null, total: 1, events: [item], suggestions: [] }),
    })
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    const { queryClient } = renderApp('/admin/yearbook')
    await chooseFirst(user)
    await user.click(printButton())
    expect(await screen.findByRole('button', { name: 'Continuar a impresión' })).toBeEnabled()
    item = milestone(1, { title: 'Con otro título' })
    await act(async () => { await invalidateEventQueries(queryClient, 1) })
    expect(await screen.findByRole('alert')).toHaveTextContent(/Los recuerdos han cambiado/)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(print).not.toHaveBeenCalled()
    await user.click(await screen.findByRole('button', { name: 'Página siguiente' }))
    expect(within(preview()).getByText('Con otro título')).toBeInTheDocument()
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
    await chooseFirst(user)
    await user.click(screen.getByText('Incluir notas'))
    await waitFor(() => expect(printButton()).toBeEnabled())
    await user.click(screen.getByRole('button', { name: 'Imprimir o guardar PDF' }))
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
    await chooseFirst(user)
    await user.click(printButton())
    expect(reads).toBe(2)
    expect(button('Preparando el libro…')).toBeDisabled()
    await user.click(button('Cancelar'))
    await act(async () => { pending.resolve(response); await pending.promise })
    expect(print).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(document.querySelector('[data-printing]')).toBeNull()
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
    await chooseFirst(user)
    await user.click(printButton())
    expect(reads).toBe(2)
    await act(async () => { void queryClient.invalidateQueries({ queryKey: ['timeline'] }) })
    await waitFor(() => expect(reads).toBe(3))
    await act(async () => { validating.resolve(response); await validating.promise })
    expect(await screen.findByText('Los recuerdos han cambiado. Revisa la selección antes de imprimir.')).toBeInTheDocument()
    expect(print).not.toHaveBeenCalled()
    await act(async () => { refreshing.resolve(response); await refreshing.promise })
    print.mockRestore()
  })
})
