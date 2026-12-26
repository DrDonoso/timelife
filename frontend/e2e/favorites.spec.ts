import { devices } from '@playwright/test'
import type { CategoryOut, ChildOut, EventOut } from '../src/api/schema.gen'
import { BASE_URL } from './server'
import { ANONYMOUS, DEV_PASSWORD, expect, getJson, openUserMenu, send, storageStateOf, test, uniqueSuffix } from './support'

test.use({ storageState: storageStateOf('viewer') })

test('private favorites follow the account across devices and respect the trash', async ({ page, browser, playwright }, testInfo) => {
  const admin = await playwright.request.newContext({ baseURL: BASE_URL, storageState: storageStateOf('admin') })
  const phone = await browser.newContext({ ...devices['Pixel 7'], baseURL: BASE_URL, storageState: ANONYMOUS })
  const suffix = uniqueSuffix(testInfo)
  // Leave the first child's timeline alone for the read-only projects.
  const [, sibling] = await getJson<ChildOut[]>(admin, '/api/children')
  const [category] = await getJson<CategoryOut[]>(admin, '/api/categories')
  const child = await send<ChildOut>(admin, 'POST', '/api/admin/children', { name: `Ada ${suffix}` })
  let event: EventOut | undefined
  try {
    const title = `Un cuento ${suffix}`
    event = await send<EventOut>(admin, 'POST', '/api/admin/events', {
      title, date: '2025-12-01', child_ids: [child.id, sibling.id], category_ids: [category.id],
    })
    const bookmark = `/api/favorites/${event.id}`
    await send(phone.request, 'POST', '/api/auth/dev-login', { username: 'viewer', password: DEV_PASSWORD })
    const mobile = await phone.newPage()
    await mobile.goto(`/c/${child.slug}/e/${event.id}`)
    const card = mobile.getByRole('dialog', { name: title })
    await card.getByRole('button', { name: 'Guardar en mis favoritos · Solo tú' }).tap()
    await expect(card.getByRole('button', { name: /Quitar de mis favoritos/ })).toHaveAttribute('aria-pressed', 'true')
    await card.getByRole('button', { name: 'Cerrar' }).tap()
    await mobile.getByRole('link', { name: 'Mis favoritos' }).tap()
    await expect(mobile.getByRole('heading', { name: title })).toBeVisible()
    await (await openUserMenu(mobile)).getByRole('button', { name: 'Cerrar sesión' }).tap()

    // Same phone, different account: no list or heart inherited from the viewer.
    const form = mobile.getByRole('form', { name: 'Acceso de desarrollo' })
    await form.getByRole('radio', { name: 'Administrador' }).click()
    await form.getByLabel('Contraseña').fill(DEV_PASSWORD)
    await form.getByRole('button', { name: 'Entrar' }).click()
    await mobile.getByRole('link', { name: 'Mis favoritos' }).tap()
    await expect(mobile.getByText('Aún no tienes favoritos')).toBeVisible()
    expect(await getJson(mobile.request, bookmark)).toEqual({ saved: false })
    await send(admin, 'PUT', bookmark)

    // The independent viewer session on desktop still has the shared, text-only milestone.
    await page.goto('/favorites')
    const list = page.getByRole('list', { name: 'Mis favoritos' })
    for (const name of [child.name, sibling.name, 'Todos juntos']) {
      const filter = page.getByRole('radio', { name, exact: true })
      await filter.click()
      await expect(filter).toBeChecked()
      await expect(filter).toContainText('· 1')
      await expect(list.getByRole('link')).toHaveCount(1)
    }
    await list.getByRole('link', { name: new RegExp(`^${title}`) }).press('Enter')
    const original = page.getByRole('dialog', { name: title })
    await expect(original.getByRole('button', { name: /Quitar de mis favoritos/ })).toBeVisible()
    await page.goBack()
    await expect(original).toBeHidden()
    await list.getByRole('button', { name: `Quitar «${title}» de mis favoritos` }).click()
    await expect(page.getByText('Aún no tienes favoritos')).toBeVisible()
    expect(await getJson(admin, bookmark)).toEqual({ saved: true })

    await send(page.request, 'PUT', bookmark)
    await send(admin, 'DELETE', `/api/admin/events/${event.id}`)
    await page.reload()
    await expect(page.getByRole('radio', { name: 'Todos juntos' })).toContainText('· 0')
    await send(admin, 'POST', `/api/admin/trash/${event.id}/restore`)
    await page.reload()
    await expect(list.getByText(title)).toBeVisible()
    await send(admin, 'DELETE', `/api/admin/events/${event.id}`)
    await send(admin, 'DELETE', `/api/admin/trash/${event.id}`)
    event = undefined
    await page.reload()
    await expect(page.getByText('Aún no tienes favoritos')).toBeVisible()
  } finally {
    await phone.close()
    if (event) {
      const current = await getJson<EventOut>(admin, `/api/admin/events/${event.id}`)
      if (!current.deleted_at) await send(admin, 'DELETE', `/api/admin/events/${event.id}`)
      await send(admin, 'DELETE', `/api/admin/trash/${event.id}`)
    }
    await send(admin, 'DELETE', `/api/admin/children/${child.id}`)
    await admin.dispose()
  }
})
