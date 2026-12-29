import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, expect, it, vi } from 'vitest'
import type { YearVideoIn, YearVideoJobOut } from '../../api/schema.gen'
import { ADMIN_SESSION, mockSignedIn, renderApp, reply, VIEWER_SESSION, type MockRequest } from '../../utils/test-utils'
import type { Scene } from './montage'

const page = '/admin/year-video'
const jobs = '/api/admin/year-video/jobs'
const scenes = 'GET /api/admin/year-video/scenes'
const button = (name: string) => screen.getByRole('button', { name })
const radio = (name: RegExp | string) => screen.getByRole('radio', { name })
const preview = () => screen.findByRole('region', { name: 'Vista previa' })
const create = () => button('Crear vídeo MP4')
const poster = { id: 'cover', kind: 'poster', thumb_url: '/thumb', display_url: '/display', video_url: null } as const

function event(id: number, overrides: Partial<Scene> = {}): Scene {
  return {
    id, title: `Hito ${id}`, day_order: id, date: '2025-01-02', created_at: '2025-02-02T10:00:00Z',
    child_ids: [1], cover: null, ...overrides,
  }
}

function job(overrides: Partial<YearVideoJobOut> = {}): YearVideoJobOut {
  return {
    id: 'film', status: 'rendering', done: 36, total: 75, error: null, expires_at: null,
    options: {
      year: 2025, locale: 'pt', intro: false, dates: true, fades: false, motion: false, music: 'stars', resolution: 720,
      cut: 'highlights', child_ids: [1], event_ids: [2], poster_ids: [2], revision: 'abc',
    },
    ...overrides,
  }
}

async function review(user: ReturnType<typeof userEvent.setup>) {
  await user.click(button('Revisar selección'))
  return within(await screen.findByRole('dialog', { name: 'Revisar selección' }))
}

beforeAll(async () => { await import('./YearVideoPage') })

it('opens with the first and last pictures of the cut, without renumbering milestones', async () => {
  const user = userEvent.setup()
  const all = [
    event(1),
    event(2, { cover: { ...poster, display_url: '/first' } }),
    event(3, { cover: { ...poster, display_url: '/middle' } }),
    event(4, { cover: { ...poster, kind: 'video', display_url: '/last', video_url: '/clip' } }),
  ]
  mockSignedIn(ADMIN_SESSION, { [`GET ${jobs}`]: [], [scenes]: { revision: 'abc', scenes: all } })
  renderApp(page)
  const coverImages = async () => Array.from((await preview()).querySelectorAll('[data-visible] > img'), (img) => img.getAttribute('src'))
  const player = await preview()
  expect(within(player).getByText('Nuestro año')).toBeVisible()
  expect(player.querySelector('strong')).toHaveTextContent(String(new Date().getFullYear()))
  expect(await coverImages()).toEqual(['/first', '/last'])
  expect(player.querySelector('video')).toBeNull()
  expect(radio(/Año completo.*4 de 4.*0:15/)).toBeChecked()
  await user.click(button('Escena siguiente'))
  expect(within(player).getByText('Escena 1 de 4')).toBeVisible()
  expect(within(player).getByText('Hito 1')).toBeVisible()
  await user.click(button(`Portada de ${new Date().getFullYear()}`))
  expect(within(player).getByRole('slider')).toHaveValue('0')
  const choices = await review(user)
  await user.click(choices.getByRole('checkbox', { name: /^Hito 4 / }))
  await user.click(button('Listo'))
  expect(await coverImages()).toEqual(['/first', '/middle'])
})

it('preserves both cuts across swaps at the highlights limit, removal and emptying the full year', async () => {
  const user = userEvent.setup()
  const all = Array.from({ length: 31 }, (_, i) => event(i + 1))
  mockSignedIn(ADMIN_SESSION, { [`GET ${jobs}`]: [], [scenes]: { revision: 'abc', scenes: all } })
  renderApp(page)
  expect(within(await preview()).getByText('Nuestro año')).toBeVisible()
  expect(radio(/Año completo.*31 de 31.*1:36/)).toBeChecked()
  await user.click(screen.getByText('Mostrar portada'))
  expect(within(await preview()).getByText('Hito 1')).toBeVisible()
  expect(radio(/Año completo.*31 de 31.*1:33/)).toBeChecked()
  expect(radio('1080p')).toBeChecked()
  expect(button('Todos juntos')).toHaveAttribute('aria-pressed', 'true')
  expect(button('Reproducir')).toBeEnabled()
  await review(user)
  await user.click(button('Quitar selección'))
  await user.click(button('Listo'))
  expect(await screen.findByText('Elige al menos un hito para ver el vídeo.')).toBeVisible()
  expect(create()).toBeDisabled()
  const full = await review(user)
  await user.click(full.getByRole('checkbox', { name: /^Hito 3 / }))
  await user.click(button('Listo'))
  await user.click(radio(/Resumen.*30 de 31.*1:30/))
  const highlights = await review(user)
  const missing = highlights.getByRole('checkbox', { checked: false })
  expect(missing).toBeDisabled()
  await user.click(button('Sustituir «Hito 1»'))
  expect(highlights.getByRole('button', { name: /^Hito 16 / })).toHaveFocus()
  await user.click(highlights.getByRole('button', { name: /^Hito 16 / }))
  const replacement = highlights.getByRole('checkbox', { name: /^Hito 16 / })
  expect(replacement).toBeChecked()
  expect(replacement).toHaveFocus()
  expect(highlights.getByRole('checkbox', { name: /^Hito 1 / })).not.toBeChecked()
  await user.click(highlights.getByRole('checkbox', { name: /^Hito 2 / }))
  await user.click(button('Listo'))
  await user.click(radio(/Año completo.*1 de 31.*0:03/))
  expect(within(await preview()).getByText('Hito 3')).toBeVisible()
  await user.click(radio(/Resumen.*29 de 31.*1:27/))
  expect(within(await preview()).getByText('Hito 3')).toBeVisible()
  await review(user)
  await user.click(button('Restaurar sugerencias'))
  await user.click(button('Listo'))
  expect(radio(/Resumen.*30 de 31.*1:30/)).toBeChecked()
  expect(within(await preview()).getByText('Hito 1')).toBeVisible()
})

it('filters shared events once, retries a broken cover and submits the reviewed poster and switches', async () => {
  const user = userEvent.setup()
  const shared = event(1, { child_ids: [1, 2], cover: poster })
  const post = vi.fn(({ body }: MockRequest) => reply(202, job({ total: 150, options: body as YearVideoIn })))
  mockSignedIn(ADMIN_SESSION, {
    [`GET ${jobs}`]: [], [`POST ${jobs}`]: post, [`DELETE ${jobs}/film`]: reply(204),
    [scenes]: { revision: 'abc', scenes: [event(2, { child_ids: [2] }), shared, shared] },
  })
  renderApp(page)
  const player = await preview()
  expect(radio(/Año completo.*2 de 2.*0:09/)).toBeChecked()
  expect(screen.getByText(/imagen de portada de «Hito 1»/)).toBeVisible()
  expect(player.querySelector('video')).toBeNull()
  fireEvent.error(player.querySelector('img')!)
  expect(create()).toBeDisabled()
  await user.click(button('Reintentar'))
  expect(create()).toBeEnabled()
  await user.click(button('Ana'))
  expect(radio(/Año completo.*1 de 1.*0:06/)).toBeChecked()
  await user.click(radio('720p'))
  await user.click(screen.getByText('Mostrar fechas'))
  await user.click(screen.getByText('Fundidos suaves'))
  expect((await preview()).querySelector('time')).toBeNull()
  await user.click(create())
  expect(await screen.findByRole('progressbar')).toHaveAttribute('aria-valuenow', '24')
  expect(post.mock.calls[0][0].body).toEqual({
    year: new Date().getFullYear(), locale: 'es', child_ids: [1], cut: 'full', event_ids: null, poster_ids: [1],
    resolution: 720, intro: true, dates: false, motion: true, fades: false, music: null, revision: 'abc',
  })
  await user.click(button('Cancelar creación'))
  expect(await screen.findByRole('button', { name: 'Crear vídeo MP4' })).toBeEnabled()
  expect(radio('720p')).toBeChecked()
  expect(radio(/Año completo.*1 de 1/)).toBeChecked()
  expect(screen.getByRole('switch', { name: 'Fundidos suaves' })).not.toBeChecked()
})

it('previews only the selected track and does not silently export if it fails', async () => {
  const user = userEvent.setup()
  const post = vi.fn(({ body }: MockRequest) => reply(202, job({ options: body as YearVideoIn })))
  mockSignedIn(ADMIN_SESSION, {
    [`GET ${jobs}`]: [], [`POST ${jobs}`]: post, [scenes]: { revision: 'abc', scenes: [event(1, { cover: poster })] },
  })
  renderApp(page)
  const player = await preview()
  const select = screen.getByRole('button', { name: /Música de fondo/ })
  expect(select).toHaveTextContent('Sin música')
  expect(player.querySelector('audio')).toBeNull()
  await user.click(select)
  expect(screen.getAllByRole('option')).toHaveLength(11)
  await user.click(screen.getByRole('option', { name: /Luciérnagas/ }))
  expect(player.querySelector('audio')).toHaveAttribute('src', '/music/fireflies.mp3')
  fireEvent.error(player.querySelector('audio')!)
  expect(screen.getByRole('alert')).toHaveTextContent(/reproducir la música/)
  expect(create()).toBeDisabled()
  fireEvent.error(player.querySelector('img')!)
  await user.click(select)
  await user.click(screen.getByRole('option', { name: /Horizonte/ }))
  expect(screen.getByRole('alert')).toHaveTextContent(/mostrar «Hito 1»/)
  expect(create()).toBeDisabled()
  await user.click(button('Reintentar'))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(player.querySelector('audio')).toHaveAttribute('src', '/music/horizon.mp3')
  await user.click(create())
  await screen.findByRole('progressbar')
  expect(post.mock.calls[0][0].body).toMatchObject({ music: 'horizon' })
  expect(select).toBeDisabled()
})

it('recovers an export, keeps the reviewed still even after conversion and requires the download warning', async () => {
  const user = userEvent.setup()
  let current = job({ status: 'finalizing', done: 74 })
  const requests = mockSignedIn(ADMIN_SESSION, {
    [`GET ${jobs}`]: () => [current], [`DELETE ${jobs}/film`]: reply(204),
    [scenes]: { revision: 'abc', scenes: [event(1), event(2, { cover: { ...poster, kind: 'video', video_url: '/video' } })] },
  })
  const { queryClient } = renderApp(page)
  const player = await preview()
  expect(player.querySelector('video')).toBeNull()
  expect(player.querySelector('img')).toHaveAttribute('src', '/display')
  expect(player.querySelector<HTMLElement>('.backdrop')?.style.backgroundImage).toBe('url("/display")')
  expect(player.querySelector('audio')).toHaveAttribute('src', '/music/stars.mp3')
  expect(screen.getByRole('button', { name: /Música de fondo/ })).toBeDisabled()
  expect(player.querySelector('time')).toHaveTextContent('2 de janeiro de 2025')
  expect(screen.getByRole('switch', { name: 'Mostrar portada' })).not.toBeChecked()
  expect(requests.mock.calls.some(([url]) => String(url).endsWith('scenes?year=2025'))).toBe(true)
  expect(radio(/Resumen.*1 de 2/)).toBeChecked()
  expect(button('Revisar selección')).toBeDisabled()
  expect(screen.getByRole('progressbar', { name: 'Comprobando el MP4' })).toHaveAttribute('aria-valuenow', '98')
  current = job({ status: 'ready', done: 75, expires_at: '2026-12-26T10:00:00Z' })
  await queryClient.invalidateQueries({ queryKey: ['admin'] })
  await user.click(await screen.findByRole('button', { name: 'Descargar MP4' }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Antes de descargar' }))
  await waitFor(() => expect(dialog.getByText(/fuera de los controles de acceso/)).toBeVisible())
  expect(dialog.getByRole('link', { name: 'Descargar MP4' })).toHaveAttribute('href', `${jobs}/film/download`)
  await user.click(button('Cancelar'))
  await user.click(button('Descartar vídeo'))
  expect(await screen.findByRole('button', { name: 'Crear vídeo MP4' })).toBeEnabled()
  expect(radio('720p')).toBeChecked()
})

it('keeps eligible choices editable on failure and refreshes a stale catalogue before retrying', async () => {
  const user = userEvent.setup()
  const post = vi.fn().mockReturnValueOnce(reply(409, { code: 'year_video_changed' })).mockReturnValue(reply(202, job()))
  const read = vi.fn().mockReturnValueOnce({ revision: 'abc', scenes: [event(1), event(2)] })
    .mockReturnValue({ revision: 'def', scenes: [event(1), event(2, { title: 'Título nuevo' })] })
  mockSignedIn(ADMIN_SESSION, {
    [`GET ${jobs}`]: [job({ status: 'failed', error: 'year_video_interrupted' })], [`POST ${jobs}`]: post, [scenes]: read,
  })
  renderApp(page)
  await preview()
  expect(screen.getByRole('alert')).toHaveTextContent(/interrumpido/)
  await user.click(create())
  expect(await screen.findByText('Título nuevo')).toBeVisible()
  expect(screen.getByRole('alert')).toHaveTextContent(/hitos han cambiado/)
  await user.click(create())
  expect(await screen.findByRole('progressbar')).toBeVisible()
  expect(post.mock.calls[1][0].body).toMatchObject({ event_ids: [2], cut: 'highlights', revision: 'def' })
})

it('restores the correct selection when the first request for progress fails', async () => {
  const user = userEvent.setup()
  const load = vi.fn().mockReturnValueOnce(reply(503)).mockReturnValue([job()])
  mockSignedIn(ADMIN_SESSION, {
    [`GET ${jobs}`]: load, [scenes]: { revision: 'abc', scenes: [event(1), event(2, { cover: poster })] },
  })
  renderApp(page)
  await user.click(await screen.findByRole('button', { name: 'Reintentar' }))
  await screen.findByRole('progressbar')
  expect(within(await preview()).getByText('Hito 2')).toBeVisible()
  expect(radio(/Resumen.*1 de 2/)).toBeChecked()
  expect(radio('720p')).toBeChecked()
})

it('does not expose the page or fetch private scenes as a viewer', async () => {
  const requests = mockSignedIn(VIEWER_SESSION)
  const { router } = renderApp(page)
  await waitFor(() => expect(router.state.location.pathname).not.toBe(page))
  expect(requests.mock.calls.some(([url]) => String(url).includes(page))).toBe(false)
})
