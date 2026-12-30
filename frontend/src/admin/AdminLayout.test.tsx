import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VersionStatusOut } from '../api/schema.gen'
import { ADMIN_SESSION, mockSignedIn, renderApp, renderWithProviders, reply } from '../utils/test-utils'
import { AdminLayout } from './AdminLayout'

afterEach(() => {
  window.innerWidth = 1024
  window.dispatchEvent(new Event('resize'))
})

describe('AdminLayout', () => {
  it('opens the history before the check finishes and shows the newer release without opening another dialog', async () => {
    const installed = { version: '20261230', build_date: '2026-12-30' }
    let finish: (result: VersionStatusOut) => void = () => {}
    const check = vi.fn(() => new Promise<VersionStatusOut>((resolve) => (finish = resolve)))
    mockSignedIn(ADMIN_SESSION, { 'GET /api/version': installed, 'GET /api/admin/version-status': check })
    const user = userEvent.setup()
    const { router } = renderApp('/admin/categories')
    const button = await screen.findByRole('button', { name: 'Versión 20261230 · Buscando actualizaciones… · Ver novedades' })
    await user.click(button)
    const dialog = await screen.findByRole('dialog', { name: 'Novedades' })
    expect(within(dialog).getByText('Versión 20261230 · 30 dic 2026 · Buscando actualizaciones…')).toBeInTheDocument()
    await act(async () => finish({ ...installed, status: 'outdated', latest: '20261230.02' }))
    expect(await within(dialog).findByText('Versión 20261230 · 30 dic 2026 · Disponible: 20261230.02')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(button).toHaveFocus())
    expect(button).toHaveAccessibleName('Versión 20261230 · Disponible: 20261230.02 · Ver novedades')
    expect(router.state.location.pathname).toBe('/admin/categories')
    expect(check).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Menú de usuario: Ada Admin' }))
    const account = await screen.findByRole('dialog', { name: 'Menú de usuario' })
    expect(within(account).queryByRole('button', { name: 'Novedades' })).not.toBeInTheDocument()
  })

  it('keeps the history available even when both version requests fail', async () => {
    const offline = reply(503, { code: 'request_timeout' })
    const check = vi.fn(() => offline)
    mockSignedIn(ADMIN_SESSION, { 'GET /api/version': offline, 'GET /api/admin/version-status': check })
    const user = userEvent.setup()
    renderApp('/admin/categories')
    await user.click(await screen.findByRole('button', { name: /Novedades · No se pudo comprobar la última versión/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Novedades' })
    expect(await within(dialog).findByText('No se pudo comprobar la última versión')).toBeInTheDocument()
    expect(within(dialog).getAllByRole('heading', { level: 5 }).length).toBeGreaterThan(0)
    expect(check).toHaveBeenCalledTimes(1)
  })

  it('desktop: the language menu sits in the top bar', async () => {
    mockSignedIn(ADMIN_SESSION)
    const user = userEvent.setup()
    renderWithProviders(<AdminLayout />, { route: '/admin' })
    expect(await screen.findByRole('navigation', { name: 'Secciones' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Idioma: Español · ES' }))
    const menu = await screen.findByRole('menu', { name: 'Idioma: Español · ES' })
    await user.click(within(menu).getByRole('menuitemradio', { name: 'English' }))
    expect(await screen.findByRole('navigation', { name: 'Sections' })).toBeInTheDocument()
    expect(document.documentElement.lang).toBe('en')
    expect(screen.getByRole('button', { name: 'Language: English · EN' })).toHaveTextContent('EN')
  })

  it('phone: the languages are listed in the account panel', async () => {
    window.innerWidth = 390
    mockSignedIn(ADMIN_SESSION)
    const user = userEvent.setup()
    renderWithProviders(<AdminLayout />, { route: '/admin' })
    const account = await screen.findByRole('button', { name: 'Menú de usuario: Ada Admin' })
    expect(screen.queryByRole('button', { name: /^Idioma: / })).not.toBeInTheDocument()

    await user.click(account)
    const panel = await screen.findByRole('dialog', { name: 'Menú de usuario' })
    await user.click(within(within(panel).getByRole('radiogroup', { name: 'Idioma' })).getByRole('radio', { name: 'English' }))
    expect(document.documentElement.lang).toBe('en')
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'User menu' })).toBeInTheDocument())
    expect(within(screen.getByRole('dialog', { name: 'User menu' })).getByRole('link', { name: 'Timeline' })).toBeInTheDocument()
  })
})
