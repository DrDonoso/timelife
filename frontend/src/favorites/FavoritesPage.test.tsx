import { focusManager } from '@tanstack/react-query'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { deferred, eventOut, eventPage, imageOut, summary } from '../admin/events/testing'
import { qk } from '../api/queries'
import { ADMIN_SESSION, VIEWER_SESSION, mockSignedIn, preloadLazyRoutes, renderApp, reply, type MockRequest } from '../utils/test-utils'

const shared = summary(7, { title: 'Juntos', child_ids: [1, 2], cover: imageOut('cover') })
const solo = summary(8, { title: 'Primer diente' })

beforeAll(preloadLazyRoutes)
afterEach(() => focusManager.setFocused(undefined))

describe('My favorites', () => {
  it('starts on All together, filters without switching timelines and keeps the list when a detail closes', async () => {
    const user = userEvent.setup()
    const read = vi.fn(() => ({ saved: true }))
    mockSignedIn(VIEWER_SESSION, {
      'GET /api/children/1/timeline': { child_id: 1, total: 0, events: [] },
      'GET /api/favorites': ({ url }: MockRequest) =>
        eventPage(url.searchParams.get('child_id') === '2' ? [shared] : [solo, shared]),
      'GET /api/favorites/7': read,
      'GET /api/events/7': eventOut({ title: shared.title, child_ids: shared.child_ids }),
    })
    const { router } = renderApp('/c/ana?q=algo')
    await user.click(await screen.findByRole('link', { name: 'Mis favoritos' }))
    expect(await screen.findByText('2 favoritos')).toBeInTheDocument()
    expect(screen.getByText('Solo tú')).toBeVisible()
    expect(screen.getByRole('radio', { name: 'Todos juntos', checked: true })).toHaveTextContent('· 2')
    expect(screen.getByText('Ana y Leo')).toBeVisible()
    expect(read).not.toHaveBeenCalled()
    await user.click(screen.getByRole('radio', { name: 'Leo' }))
    expect(await screen.findByText('1 favorito')).toBeInTheDocument()
    expect(screen.queryByText(solo.title)).toBeNull()
    await user.click(screen.getByRole('button', { name: /Ordenar favoritos/ }))
    await user.click(await screen.findByRole('option', { name: /Fecha del hito/ }))
    const link = await screen.findByRole('link', { name: /^Juntos/ })
    expect(link).toHaveAttribute('href', '/favorites/e/7?child=2&sort=date')
    await user.click(link)
    const detail = await screen.findByRole('dialog', { name: shared.title })
    expect(await within(detail).findByRole('button', { name: /Quitar de mis favoritos/, pressed: true })).toBeVisible()
    await user.click(within(detail).getByRole('button', { name: 'Cerrar' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/favorites'))
    expect(router.state.location.search).toBe('?child=2&sort=date')
    expect(screen.getByRole('radio', { name: 'Leo', checked: true })).toHaveTextContent('· 1')
    expect(localStorage.getItem('timelife.child')).toBe('ana')
  })

  it('keeps the confirmed card and total on failure, then returns to the previous page after retry', async () => {
    const user = userEvent.setup()
    let calls = 0
    mockSignedIn(ADMIN_SESSION, {
      'GET /api/favorites': ({ url }: MockRequest) => {
        const page = Number(url.searchParams.get('page'))
        const rows = calls < 2 ? [shared, solo] : [shared]
        return eventPage(rows.slice(page - 1, page), { page, pageSize: 1, total: rows.length })
      },
      'DELETE /api/favorites/8': () => ++calls === 1 ? reply(503) : reply(204),
    })
    const { router } = renderApp('/favorites')
    await user.click(await screen.findByRole('button', { name: 'Siguiente' }))
    const remove = await screen.findByRole('button', { name: 'Quitar «Primer diente» de mis favoritos' })
    await user.click(remove)
    const alert = await screen.findByRole('alert')
    expect(screen.getByText('2 favoritos')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /^Primer diente/ })).toBeVisible()
    expect(router.state.location.search).toBe('?page=2')
    await user.click(within(alert).getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByRole('link', { name: /^Juntos/ })).toBeVisible()
    expect(await screen.findByText('1 favorito')).toBeInTheDocument()
    expect(router.state.location.search).toBe('')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('distinguishes a filtered empty list and refreshes on focus even just after opening', async () => {
    const user = userEvent.setup()
    let elsewhere = false
    const fetch = mockSignedIn(VIEWER_SESSION, {
      'GET /api/memories': { announced_on: null, opened_on: null },
      'GET /api/favorites': () => eventPage(elsewhere ? [solo] : []),
    })
    renderApp('/favorites?child=2')
    await waitFor(() => expect(screen.getByText('No tienes favoritos de Leo')).toBeVisible())
    await user.click(screen.getByRole('button', { name: 'Ver todos los favoritos' }))
    await waitFor(() => expect(screen.getByText(/Abre un hito y pulsa el corazón/)).toBeVisible())
    expect(fetch.mock.calls.some(([url]) => String(url).startsWith('/api/timeline'))).toBe(false)
    elsewhere = true
    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })
    expect(await screen.findByText(solo.title)).toBeVisible()
  })

  it('does not reuse a private page or a late mutation across accounts', async () => {
    const user = userEvent.setup()
    const removal = deferred<unknown>()
    let viewer = true
    mockSignedIn(VIEWER_SESSION, {
      'GET /api/favorites': () => eventPage(viewer ? [shared] : [solo]),
      'DELETE /api/favorites/7': () => removal.promise,
    })
    const { queryClient } = renderApp('/favorites')
    await user.click(await screen.findByRole('button', { name: 'Quitar «Juntos» de mis favoritos' }))
    viewer = false
    await act(async () => { queryClient.setQueryData(qk.session, ADMIN_SESSION) })
    expect(await screen.findByText(solo.title)).toBeVisible()
    await act(async () => removal.resolve(reply(204)))
    await waitFor(() => expect(queryClient.isMutating()).toBe(0))
    expect(screen.queryByText(shared.title)).toBeNull()
    expect(screen.getByText(solo.title)).toBeVisible()
  })
})
