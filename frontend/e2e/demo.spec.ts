import AxeBuilder from '@axe-core/playwright'
import { devices, type Locator, type Page, type TestInfo } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { extractImages, extractText, getDocumentProxy } from 'unpdf'
import { chooseLanguage, escapeRegExp, expect, expectInstallable, fixture, setPressed, test as base, touchscreen, waitForAnimations } from './support'

// The public demo (playwright.demo.config.ts): the static build with its in-browser API. Besides
// each test's own checks, nothing may go wrong unnoticed: no uncaught error, no console error (the
// demo logs one for any /api request it does not serve) and no HTTP error response.
const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, provide) => {
      const problems: string[] = []
      page.on('pageerror', (error) => problems.push(`uncaught: ${error.message}`))
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(`console: ${message.text()}`)
      })
      page.on('response', (response) => {
        if (response.status() >= 400) problems.push(`HTTP ${response.status()} ${response.request().method()} ${response.url()}`)
      })
      await provide(problems)
      expect(problems).toEqual([])
    },
    { auto: true },
  ],
})

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']

test('leaves other pages printable after visiting the yearbook', async ({ page, isMobile }) => {
  test.skip(isMobile, 'uses the desktop sidebar without a document reload')
  await page.goto('/admin/categories')
  const heading = page.getByRole('heading', { name: 'Categories', exact: true })
  await expect(heading).toBeVisible()
  await page.getByRole('link', { name: 'Yearbook' }).click()
  await expect(page.getByRole('heading', { name: 'Yearbook' })).toBeVisible()
  await page.getByRole('link', { name: 'Categories', exact: true }).click()
  await expect(heading).toBeVisible()
  await page.emulateMedia({ media: 'print' })
  await expect(heading).toBeVisible()
})

async function openYearbook(page: Page, day = '2026-12-25') {
  await page.clock.setFixedTime(new Date(`${day}T10:00:00Z`))
  await page.goto('/admin/yearbook')
  await notifications(page).getByRole('status').filter({ hasText: /^Welcome to the Timelife demo/ }).getByRole('button').click()
}

async function chooseMilestones(page: Page, isMobile: boolean, titles: string[]) {
  await page.getByRole('button', { name: 'Choose milestones' }).click()
  const choices = page.getByRole('dialog', { name: 'Available milestones' })
  for (const title of titles) {
    await choices.getByRole('checkbox', { name: new RegExp(`^${escapeRegExp(title)}`) }).check()
  }
  await expect(choices.getByText(`${titles.length} milestones selected`)).toBeVisible()
  await choices.getByRole('button', { name: isMobile ? 'View book' : 'Done' }).click()
  await expect(choices).toBeHidden()
  return page.getByRole('region', { name: 'Book preview' })
}

async function downloadYearbook(page: Page, isMobile: boolean, testInfo: TestInfo) {
  const button = page.getByRole('button', { name: 'Download PDF' })
  const [file] = await Promise.all([page.waitForEvent('download'), isMobile ? button.tap() : button.click()])
  expect(file.suggestedFilename()).toBe('timelife-2026.pdf')
  const path = testInfo.outputPath('yearbook.pdf')
  await file.saveAs(path)
  const bytes = await readFile(path)
  const size = bytes.byteLength
  const pdf = await getDocumentProxy(bytes)
  try {
    const { text } = await extractText(pdf)
    const images = []
    for (let i = 1; i <= pdf.numPages; i++) {
      const photos = await extractImages(pdf, i)
      images.push(photos.map(({ width, height, bounds }) => ({ width, height, bounds })))
    }
    const { view } = await pdf.getPage(1)
    expect(view[2]).toBeCloseTo(595.28, 1)
    expect(view[3]).toBeCloseTo(841.89, 1)
    return { size, images, text: text.map((value) => value.replace(/\s+/g, ' ').trim()) }
  } finally {
    await pdf.loadingTask.destroy()
  }
}

test('the yearbook offers previous years when the current year is empty', async ({ page }) => {
  await openYearbook(page, '2027-01-01')
  await page.getByRole('button', { name: 'Emma', exact: true }).click()
  await expect(page.getByText('There are no milestones for this selection.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeDisabled()
  await page.getByRole('button', { name: /Year/ }).click()
  await page.getByRole('option', { name: '2026' }).click()
  await expect(page.getByRole('button', { name: 'Choose milestones' })).toBeEnabled()
})

test('downloads a compact private yearbook in one tap @mobile', async ({ page, isMobile }, testInfo) => {
  await openYearbook(page)
  await page.getByRole('button', { name: 'Emma', exact: true }).click()
  await page.getByRole('button', { name: 'Leo', exact: true }).click()
  await expect(page.getByRole('switch', { name: 'Include notes' })).not.toBeChecked()
  await expect(page.getByRole('switch', { name: 'Include places' })).not.toBeChecked()
  const titles = [
    'Rolls over', 'Counts to three', 'First haircut', 'Two today!', 'Family holiday', 'First birthday!',
    'First steps', 'Halloween dress-up', 'Christmas Eve baking', 'Christmas Day',
  ]
  const preview = await chooseMilestones(page, isMobile, titles)
  await expect(preview.getByText('Page 1 of 11')).toBeVisible()
  await expect(preview.getByText('Emma & Leo')).toBeVisible()
  for (let turn = 0; turn < (isMobile ? 5 : 3); turn++) {
    const next = preview.getByRole('button', { name: 'Next page' })
    if (isMobile) await next.click()
    else await next.press('Enter')
  }
  await expect(preview.getByText(isMobile ? 'Page 6 of 11' : 'Pages 6 and 7 of 11')).toBeVisible()
  await expect(preview.getByRole('heading')).toHaveText(isMobile ? ['Family holiday'] : ['Family holiday', 'First birthday!'])
  await expectLoaded(preview.locator('img').first())
  const download = page.getByRole('button', { name: 'Download PDF' })
  await expect(download).toBeInViewport()
  await expect(download).toHaveAccessibleDescription(/outside Timelife.s access controls/)
  await expectAccessible(page, testInfo)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expectAccessible(page, testInfo)
  await page.emulateMedia({ media: 'print' })
  await expect(page.getByText(/^To print the book/)).toBeVisible()
  await expect(page.getByText('Family holiday')).toBeHidden()
  await page.emulateMedia({ media: 'screen' })
  const { text, images, size } = await downloadYearbook(page, isMobile, testInfo)
  expect(text).toHaveLength(11)
  expect(text[0]).toContain('Our year 2026')
  titles.forEach((title, index) => expect(text[index + 1]).toContain(title))
  expect(text[5]).toContain('27 June 2026')
  expect(text.join(' ')).not.toMatch(/High Street|Tenby|Two weeks by the sea|Alex Carter|Choose milestones/)
  expect(images.flat()).toHaveLength(9)
  expect(images[5][0].width).toBeGreaterThan(1000)
  for (const { width, height } of images.flat()) expect(Math.max(width, height)).toBeLessThanOrEqual(1200)
  // Chromium's print dialog produced more than 1.5 MB for this same 11-page demo book.
  expect(size).toBeLessThan(1_000_000)
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(preview.getByText('Family holiday')).toBeVisible()

  if (!isMobile) await page.setViewportSize({ width: 1440, height: 864 })
  await chooseLanguage(page, isMobile, 'Español')
  const translated = page.getByRole('region', { name: 'Vista previa del libro' })
  await expect(translated.getByText('27 de junio de 2026')).toBeVisible()
  await page.mouse.move(0, 0)
  await waitForAnimations(page)
  await page.screenshot({ path: testInfo.outputPath('yearbook-preview.png'), scale: 'css' })
})

async function addVideoAndLivePhoto(page: Page, notes: string, live: { title: string; location?: string } = { title: 'Live day' }) {
  // The static demo handles uploads in this tab. Chromium can decode the WebM fixture for both clips.
  const [clip, still] = await Promise.all(['paseo.webm', 'risas.jpg'].map((name) => readFile(fixture(name), 'base64')))
  return page.evaluate(async ({ clip, still, notes, live }) => {
    const video = new File([Uint8Array.from(atob(clip), (c) => c.charCodeAt(0))], 'picnic.webm', { type: 'video/webm' })
    const photo = new File([Uint8Array.from(atob(still), (c) => c.charCodeAt(0))], 'picnic.jpg', { type: 'image/jpeg' })
    const headers = { 'X-Timelife-Request': '1' }
    const urls: string[] = []
    for (const file of [video, photo]) {
      const form = new FormData()
      form.set('file', file)
      if (file === photo) form.set('motion', video)
      const upload = await fetch('/api/admin/uploads?purpose=event', { method: 'POST', body: form, headers })
      if (!upload.ok) throw new Error(`Upload failed: ${upload.status}`)
      const { id, display_url } = await upload.json()
      const event = await fetch('/api/admin/events', {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(file === video ? { title: 'Video day', date: '2026-04-10', notes } : { ...live, date: '2026-04-11' }),
          child_ids: [1], category_ids: [1], images: [{ id, name: 'Picnic' }],
        }),
      })
      if (!event.ok) throw new Error(`Creating milestone failed: ${event.status}`)
      urls.push(display_url)
    }
    return urls
  }, { clip, still, notes, live })
}

test('yearbook photos keep their full size with notes and long captions @mobile', async ({ page, isMobile }, testInfo) => {
  await openYearbook(page)
  const live = { title: 'Picnic '.padEnd(120, 'W'), location: 'Park '.padEnd(200, 'W') }
  await addVideoAndLivePhoto(page, 'Un día de pícnic.\n🌻', live)
  await page.getByRole('button', { name: 'Emma', exact: true }).click()
  await page.getByText('Include notes', { exact: true }).click()
  await page.getByText('Include places', { exact: true }).click()
  const preview = await chooseMilestones(page, isMobile, ['Video day', live.title])
  await expect(preview.getByText('Page 1 of 3')).toBeVisible()

  async function photoBox(book: Locator, title: string) {
    const image = book.locator('article').filter({ hasText: title }).locator('img')
    await expectLoaded(image)
    const { width, height, offset, available, overflow } = await image.evaluate((img) => {
      const sheet = img.closest('article')!
      const content = sheet.firstElementChild!
      const { width, height, top } = img.getBoundingClientRect()
      return {
        width, height, offset: top - sheet.getBoundingClientRect().top,
        available: content.clientWidth, overflow: content.scrollHeight - content.clientHeight,
      }
    })
    // Both fixtures are 4:3. With object-fit: contain, either dimension can limit the visible width.
    expect(Math.min(width, height * 4 / 3)).toBeGreaterThanOrEqual(available - 1)
    expect(overflow).toBeLessThanOrEqual(1)
    return { width, height, offset }
  }

  const next = preview.getByRole('button', { name: 'Next page' })
  await next.click()
  const first = await photoBox(preview, 'Video day')
  if (isMobile) await next.click()
  const second = await photoBox(preview, live.title)
  for (const key of ['width', 'height', 'offset'] as const) expect(second[key]).toBeCloseTo(first[key], 2)
  const { text, images } = await downloadYearbook(page, isMobile, testInfo)
  expect(text[1]).toContain('Un día de pícnic.')
  expect(text[2].replaceAll(' ', '')).toContain(live.location.replaceAll(' ', ''))
  expect(images[1][0]).toMatchObject({ width: 320, height: 240 })
  expect(images[2][0]).toMatchObject({ width: 480, height: 360 })
  expect(images[1][0].bounds.width).toBeCloseTo(500, 0)
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(images[2][0].bounds[key]).toBeCloseTo(images[1][0].bounds[key], 2)
  }
})

test('the yearbook PDF continues long notes and includes video posters and Live Photo stills @mobile', async ({ page, isMobile }, testInfo) => {
  await openYearbook(page)
  const notes = `START\n${'A long caption that must remain readable. '.repeat(100).trim()}\nEND`
  const sources = await addVideoAndLivePhoto(page, notes)
  await page.getByRole('button', { name: 'Emma', exact: true }).click()
  await page.getByText('Include notes', { exact: true }).click()
  await page.getByText('Show dates', { exact: true }).click()
  const preview = await chooseMilestones(page, isMobile, ['Live day', 'Video day'])
  const position = await preview.getByText(/^Page 1 of /).innerText()
  const total = Number(position.split(' ').at(-1))
  expect(total).toBeGreaterThan(3)
  const media: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/media/')) media.push(pathname)
  })
  const { text, images } = await downloadYearbook(page, isMobile, testInfo)
  expect(text).toHaveLength(total)
  expect(media.toSorted()).toEqual(sources.toSorted())
  expect(images.flat()).toHaveLength(2)
  expect(text.join(' ')).not.toContain('April 2026')
  const first = text.slice(1, -1).map((part) => part.replace(/ *\d+$/, '')).join(' ')
  expect(first).toBe(`Video day ${notes.replaceAll('\n', ' ')}`)
  expect(text.at(-1)).toContain('Live day')
})

test('year video: compares and previews independent cuts without exporting @mobile', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-12-25T10:00:00Z'))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const jobs: string[] = []
  page.on('request', (request) => { if (request.url().includes('/year-video/jobs')) jobs.push(request.method()) })
  await page.goto('/admin/year-video')
  await notifications(page).getByRole('status').filter({ hasText: /^Welcome to the Timelife demo/ }).getByRole('button').click()
  const player = page.getByRole('region', { name: 'Preview' })
  const slider = player.getByRole('slider', { name: 'Video position' })
  await expect(player.getByText('Our year')).toBeVisible()
  await expect(player.getByRole('button', { name: 'Cover for 2026' })).toHaveAttribute('aria-current', 'step')
  await expectLoaded(player.locator('img').first())
  await expect(slider).toHaveValue('0')
  await expect(page.getByRole('radio', { name: 'Full year 39 of 39 milestones 2:00' })).toBeChecked()
  await expect(page.getByRole('radio', { name: '1080p' })).toBeChecked()
  await expect(page.getByRole('switch', { name: 'Soft fades' })).toBeChecked()
  await expect(page.getByRole('switch', { name: 'Photo motion' })).not.toBeChecked()
  await expect(page.getByRole('button', { name: 'Create MP4 video' })).toBeDisabled()
  await expect(page.getByText(/requires your own Timelife server/)).toBeVisible()
  const music = page.getByRole('button', { name: /Background music/ })
  const audio = player.locator('audio')
  await expect(audio).toHaveCount(0)
  await music.click()
  await page.getByRole('option', { name: /First light/ }).click()
  await expect(audio).toHaveJSProperty('paused', true)
  await expectAccessible(page, testInfo)
  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(0)
  await expect.poll(() => audio.evaluate((track: HTMLAudioElement) =>
    !track.paused && !track.muted && track.currentTime > 0 && track.volume > 0.8,
  )).toBe(true)
  await player.getByRole('button', { name: 'Pause' }).click()
  await expect(audio).toHaveJSProperty('paused', true)
  // At 0:50, the 48-second track should be two seconds into its next loop.
  await slider.fill('1250')
  await expect.poll(() => audio.evaluate((track: HTMLAudioElement) => track.currentTime)).toBeCloseTo(2, 1)
  await expect(audio).toHaveJSProperty('seeking', false)
  await music.click()
  await page.getByRole('option', { name: 'No music' }).click()
  await expect(audio).toHaveCount(0)
  await slider.press('End')
  await expect(slider).toHaveValue('3000')
  await expect(player.getByText('Scene 39 of 39')).toBeVisible()
  await slider.press('Home')
  await player.getByRole('button', { name: 'Next scene' }).click()
  await expect(player.getByText('Scene 1 of 39')).toBeVisible()
  await player.getByRole('button', { name: 'Previous scene' }).click()
  await expect(player.getByText('Our year')).toBeVisible()
  await page.getByText('Show cover', { exact: true }).click()
  await expect(player.getByText('Rolls over')).toBeVisible()
  await expect(slider).toHaveAttribute('max', '2925')
  await player.getByRole('button', { name: 'Next scene' }).click()
  await expect(player.getByText(/^Scene 2 of /)).toBeVisible()
  await page.getByText('Photo motion', { exact: true }).click()
  await page.getByText('Soft fades', { exact: true }).click()
  await expect(page.getByRole('switch', { name: 'Photo motion' })).toBeChecked()
  await expect(page.getByRole('switch', { name: 'Soft fades' })).not.toBeChecked()
  await page.getByRole('radio', { name: /^Highlights.*30 of .*1:30/ }).click()
  const review = page.getByRole('button', { name: 'Review selection' })
  await review.click()
  const choices = page.getByRole('dialog', { name: 'Review selection' })
  await expect(choices.getByRole('checkbox', { checked: true })).toHaveCount(30)
  await expectAccessible(page, testInfo)
  await choices.getByRole('button', { name: /^Replace / }).first().click()
  await choices.getByRole('listitem').first().getByRole('button').click()
  await expect(choices.getByRole('checkbox', { checked: true })).toHaveCount(30)
  await choices.getByRole('checkbox', { checked: true }).first().uncheck()
  await choices.getByRole('button', { name: 'Done' }).click()
  await expect(choices).toBeHidden()
  await expect(review).toBeFocused()
  await expect(page.getByRole('radio', { name: /^Highlights.*29 of .*1:27/ })).toBeChecked()
  await page.getByRole('radio', { name: /^Full year/ }).click()
  await expect(player.getByText('Rolls over')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  expect(jobs).toEqual([])
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: testInfo.outputPath('year-video-preview.png'), scale: 'css', fullPage: true })
})

test('year video: plays only the cover video muted and uses a Live Photo still', async ({ page }) => {
  await openYearbook(page)
  const [, still] = await addVideoAndLivePhoto(page, 'Not part of the film')
  await page.getByRole('link', { name: 'Year in review' }).click()
  await page.getByRole('button', { name: 'Review selection' }).click()
  const choices = page.getByRole('dialog', { name: 'Review selection' })
  await choices.getByRole('button', { name: 'Clear selection' }).click()
  for (const title of ['Live day', 'Video day']) await choices.getByRole('checkbox', { name: new RegExp(`^${title}`) }).check()
  await choices.getByRole('button', { name: 'Done' }).click()
  const player = page.getByRole('region', { name: 'Preview' })
  const video = player.locator('video')
  await expect(video).toHaveCount(1)
  await expect(video).toHaveJSProperty('paused', true)
  await expect(video).toHaveJSProperty('muted', true)
  await player.getByRole('button', { name: 'Next scene' }).click()
  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0)
  await player.getByRole('button', { name: 'Pause' }).click()
  await expect(video).toHaveJSProperty('paused', true)
  // The 1.5 s clip holds its last frame through the rest of the three-second scene.
  await player.getByRole('slider').fill('130')
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) =>
    element.paused && !element.seeking && element.duration - element.currentTime < 0.01,
  )).toBe(true)
  await player.getByRole('button', { name: 'Next scene' }).click()
  await expect(video).toHaveCount(0)
  await expect(player.locator('img').first()).toHaveAttribute('src', still)
  await expect(player.getByText('Live day')).toBeVisible()
  await expect(player).not.toContainText('Not part of the film')
})

function timeline(page: Page, childName: string): Locator {
  return page.getByRole('region', { name: `${childName}'s timeline` })
}

function eventLink(page: Page, childName: string, title: string): Locator {
  return timeline(page, childName).getByRole('link', { name: new RegExp(`^${escapeRegExp(title)} · `) })
}

function notifications(page: Page): Locator {
  return page.getByRole('region', { name: 'Notifications' })
}

/** Waits until an <img> has decoded a picture (the demo draws them in the service worker). */
async function expectLoaded(image: Locator): Promise<void> {
  await expect.poll(() => image.evaluate((element: HTMLImageElement) => (element.complete ? element.naturalWidth : 0))).toBeGreaterThan(0)
}

async function expectAccessible(page: Page, testInfo: TestInfo, exclude?: string): Promise<void> {
  await waitForAnimations(page)
  const axe = new AxeBuilder({ page }).withTags(AXE_TAGS)
  const results = await (exclude ? axe.exclude(exclude) : axe).analyze()
  const blocking = results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
  if (blocking.length > 0) {
    await testInfo.attach('axe-violations.json', { body: JSON.stringify(blocking, null, 2), contentType: 'application/json' })
  }
  expect(blocking.map((violation) => `[${violation.impact}] ${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)).toEqual([])
}

test('opens straight on the first timeline, in English, without signing in @mobile', async ({ page }, testInfo) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/c\/emma$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(notifications(page).getByText(/^Welcome to the Timelife demo/)).toBeVisible()
  // The newest milestone depends on the day: the scenario moves forward with the calendar.
  const newest = timeline(page, 'Emma').getByRole('link').first()
  await expect(newest).toBeVisible()
  await expectLoaded(newest.locator('img'))
  await expectAccessible(page, testInfo)

  // Once per tab: moving around does not welcome the visitor again.
  await page.reload()
  await expect(timeline(page, 'Emma').getByRole('link').first()).toBeVisible()
  await expect(notifications(page).getByText(/^Welcome to the Timelife demo/)).toHaveCount(0)
})

test('can be installed as an app, with its icons @mobile', async ({ page }) => {
  await page.goto('/')
  await expect(timeline(page, 'Emma').getByRole('link').first()).toBeVisible()
  await expectInstallable(page)
})

test("keeps what's new in the account menu, without interrupting the visit @mobile", async ({ page }, testInfo) => {
  // The demo starts with nothing to catch up on: every note is marked as read, none is shown.
  const saved = page.waitForRequest((request) => request.url().endsWith('/api/whats-new/seen') && request.method() === 'POST')
  await page.goto('/c/emma')
  await saved
  await expect(timeline(page, 'Emma').getByRole('link').first()).toBeVisible()
  const account = page.getByRole('button', { name: /^User menu: / })
  await account.click()
  const menu = page.getByRole('dialog', { name: 'User menu' })
  // Notifications are for the real app: the demo offers none (its only service worker is its API).
  await expect(menu.getByRole('group', { name: /notifications/i })).toHaveCount(0)
  await menu.getByRole('button', { name: "What's new" }).click()
  const dialog = page.getByRole('dialog', { name: "What's new" })
  await expect(dialog.getByRole('heading', { name: "Now we tell you what's new", level: 5 })).toBeVisible()
  await expectAccessible(page, testInfo)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(account).toBeFocused()
})

test('the administration footer checks on entry and opens the history above the menu @mobile', async ({ page, isMobile }, testInfo) => {
  await page.setViewportSize({ width: isMobile ? 390 : 1180, height: 520 })
  const check = page.waitForRequest((request) => request.url().endsWith('/api/admin/version-status'))
  await page.goto('/admin/categories')
  await check
  await notifications(page).getByRole('status').filter({ hasText: /^Welcome to the Timelife demo/ }).getByRole('button').click()
  if (isMobile) await page.getByRole('button', { name: 'Open the administration menu' }).click()
  const version = page.getByRole('button', { name: "Version demo · Up to date · See what's new" })
  await expect(version).toBeInViewport({ ratio: 1 })
  await version.click()
  const dialog = page.getByRole('dialog', { name: "What's new" })
  await expect(dialog.getByText(/^Version demo · .+ · Up to date$/)).toBeVisible()
  await expect(dialog.getByRole('heading', { name: "Now we tell you what's new", level: 5 })).toBeVisible()
  await expectAccessible(page, testInfo)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(version).toBeFocused()
  await expect(page).toHaveURL(/\/admin\/categories$/)
})

test('a milestone opens with its photos, also from a deep link @mobile', async ({ page }) => {
  await page.goto('/c/leo?q=first+steps')
  await eventLink(page, 'Leo', 'First steps').click()
  const dialog = page.getByRole('dialog', { name: 'First steps' })
  await expect(dialog.getByText('Four steps to his sister, who celebrated more than anyone.')).toBeVisible()
  await expect(dialog.getByText('Victoria Park')).toBeVisible()
  await expectLoaded(dialog.getByRole('region', { name: /^Photos of/ }).locator('img').first())

  // A reload asks the static host for /c/leo/e/<id>: the SPA fallback serves the app again.
  await page.reload()
  await expect(page.getByRole('dialog', { name: 'First steps' })).toBeVisible()
})

test('the favorites shortcut fits beside Memories across header widths @mobile', async ({ page, isMobile }) => {
  await page.goto('/all')
  const header = page.getByRole('banner')
  const shortcut = header.getByRole('link', { name: 'My favorites' })
  await expect(header.getByRole('button', { name: 'Switch child: All together' })).toBeVisible()
  for (const width of isMobile ? [320, 360, 412] : [768, 1024, 1200]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(shortcut).toBeInViewport()
    const boxes = await header.locator('a, button, input').evaluateAll((controls) =>
      controls.map((control) => control.getBoundingClientRect()).filter((box) => box.width > 0)
        .map(({ left, right }) => ({ left: Math.round(left), right: Math.round(right) })),
    )
    for (const [i, box] of boxes.entries()) {
      expect(box.left, `overlap at ${width}px: ${JSON.stringify(boxes)}`).toBeGreaterThanOrEqual(boxes[i - 1]?.right ?? 0)
      expect(box.right).toBeLessThanOrEqual(width)
    }
  }
})

test('private favorites sort, filter, open and reset with the demo @mobile', async ({ page, isMobile }, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-10-21T10:00:00Z'))
  await page.goto('/all?zoom=events')
  const shortcut = page.getByRole('link', { name: 'My favorites' })
  await expect(shortcut).toBeInViewport()
  if (isMobile) await page.getByRole('button', { name: 'Search', exact: true }).click()
  const shared = 'Emma reads Leo a story'
  const solo = 'First ice cream'
  for (const title of [shared, solo]) {
    await page.getByRole('combobox', { name: 'Search milestones' }).fill(title)
    await page.getByRole('option', { name: title, exact: true }).click()
    const card = page.getByRole('dialog', { name: title })
    await card.getByRole('button', { name: /^Save to my favorites/ }).click()
    await expect(card.getByRole('button', { name: /^Remove from my favorites/ })).toHaveAttribute('aria-pressed', 'true')
    await card.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(page).toHaveURL(/\/all\?/)
  }
  if (isMobile) await page.getByRole('button', { name: 'Close search' }).click()
  await shortcut.click()
  const list = page.getByRole('list', { name: 'My favorites' })
  await expect(list.getByRole('heading')).toHaveText([solo, shared])
  await expect(page.getByRole('radio', { name: 'All together' })).toContainText('· 2')
  // React Aria briefly announces the pending buttons by ID, even after their dialogs have closed.
  await expect(page.locator('[data-live-announcer] [role="img"]')).toHaveCount(0)
  await expectAccessible(page, testInfo)
  await page.getByRole('button', { name: /Sort favorites/ }).click()
  await page.getByRole('option', { name: /Milestone date/ }).click()
  await expect(list.getByRole('heading')).toHaveText([shared, solo])
  await page.getByRole('radio', { name: 'Leo' }).click()
  await expect(list.getByRole('heading')).toHaveText([shared])
  await list.getByRole('link').click()
  const detail = page.getByRole('dialog', { name: shared })
  await expect(detail.getByRole('button', { name: /^Remove from my favorites/ })).toBeVisible()
  await detail.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.getByRole('radio', { name: 'Leo' })).toBeChecked()
  await list.getByRole('button', { name: /^Remove/ }).click()
  await page.getByRole('button', { name: 'Show all favorites' }).click()
  await expect(list.getByRole('heading')).toHaveText([solo])
  await page.reload()
  await expect(page.getByText('No favorites yet')).toBeVisible()
})

test('search highlights notes, places and words across fields on All together @mobile', async ({ page, isMobile }, testInfo) => {
  await page.goto('/all?zoom=events')
  if (isMobile) await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('combobox', { name: 'Search milestones' })
  const option = page.getByRole('option', { name: 'First trip to the zoo', exact: true })
  await search.fill('giraffes')
  await expect(page.getByText('1 milestone found')).toBeVisible()
  await expect(option.locator('mark')).toHaveText(['giraffes'])
  await expect(option.locator('mark')).toBeInViewport()
  await expect(option).toHaveAccessibleDescription(/Notes: Emma loved the giraffes/)
  await expectAccessible(page, testInfo)
  await search.fill('Cotswold')
  await expect(option.locator('mark')).toHaveText(['Cotswold'])
  await expect(option).toHaveAccessibleDescription(/Place: Cotswold Wildlife Park/)
  await search.fill('giraffes nowhere')
  await expect(page.getByText('No milestone matches “giraffes nowhere”.')).toBeVisible()
  await search.fill('zoo giraffes')
  await expect(option.locator('mark')).toHaveText(['zoo', 'giraffes'])
  await option.click()
  await expect(page.getByRole('dialog', { name: 'First trip to the zoo' })).toBeVisible()
  await expect(page).toHaveURL(/\/all\/e\/\d+\?/)
})

test("tells about the day's memories, and lists them by age @mobile", async ({ page }, testInfo) => {
  // A day with two memories in the sample data: a month after Emma's "Rides her trike" (17 October)
  // and ten months after Leo's "Rolls over" (17 January).
  await page.clock.setFixedTime(new Date('2026-11-17T10:00:00Z'))
  await page.goto('/c/emma')
  const notice = notifications(page).getByRole('status').filter({ hasText: 'On this day, 1 month ago: “Rides her trike” and 1 more memory.' })
  await expect(notice).toBeVisible()
  await expect(page.getByRole('button', { name: 'Memories · 2 new today' })).toBeVisible()
  await notice.getByRole('button', { name: 'See' }).click()
  const panel = page.getByRole('dialog', { name: 'Today’s memories' })
  await expect(panel.getByRole('heading', { level: 3 })).toHaveText(['1 month ago', '10 months ago'])
  await expectLoaded(panel.getByRole('link', { name: /^Rides her trike/ }).locator('img').first())
  await expectAccessible(page, testInfo)

  // Leo's opens over his timeline.
  await panel.getByRole('link', { name: /^Rolls over/ }).click()
  await expect(page).toHaveURL(/\/c\/leo\/e\/\d+\?zoom=events&focus=e\d+$/)
  await expect(page.getByRole('dialog', { name: 'Rolls over' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Memories', exact: true, includeHidden: true })).toHaveCount(1)
})

test('a memory glides the line to it, and then the line follows the finger again @mobile', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'scrolling the line with a finger is the phone layout')
  await page.clock.setFixedTime(new Date('2026-11-17T10:00:00Z'))
  await page.goto('/all')
  const family = page.getByRole('region', { name: 'Everyone’s timeline' })
  await expect(family.getByRole('link').first()).toBeVisible()
  await page.getByRole('button', { name: 'Memories · 2 new today' }).click()
  await page.getByRole('dialog', { name: 'Today’s memories' }).getByRole('link', { name: /^Rides her trike/ }).click()
  const card = page.getByRole('dialog', { name: 'Rides her trike' })
  await card.getByRole('button', { name: 'Close' }).click()
  await expect(card).toBeHidden()
  await expect(family.getByRole('link', { name: /^Rides her trike · / })).toBeInViewport()

  // A finger scrolls the line back up, and nothing pulls it down to the memory again. The line
  // scrolls inside the region (its only child that scrolls).
  const scrolled = () => family.evaluate((region) => Math.max(0, ...Array.from(region.children, (child) => child.scrollTop)))
  const box = await family.boundingBox()
  expect(box, 'the timeline region').not.toBeNull()
  if (!box) return
  const x = box.x + box.width * 0.75
  const before = await scrolled()
  const finger = await touchscreen(page)
  await finger.drag([x, box.y + box.height * 0.3], [x, box.y + box.height * 0.7])
  await expect.poll(scrolled).toBeLessThan(before - 100)
  await page.waitForTimeout(300)
  expect(await scrolled()).toBeLessThan(before - 100)
  await finger.detach()
})

test('shows everyone together, each child on their own line @mobile', async ({ page }, testInfo) => {
  await page.goto('/c/emma')
  await page.getByRole('button', { name: 'Switch child: Emma' }).click()
  await page.getByRole('menuitemradio', { name: /^All together/ }).click()
  await expect(page).toHaveURL(/\/all$/)
  const family = page.getByRole('region', { name: 'Everyone’s timeline' })
  await expect(family.getByRole('link').first()).toBeVisible()
  // Emma's line and Leo's, merging at the milestones they share.
  await expect(family.locator('path[data-lane]')).toHaveCount(2)
  await expectAccessible(page, testInfo)

  await page.goto('/all?q=brother+and+sister')
  await family.getByRole('link', { name: /^Brother and sister meet · .* · Emma and Leo$/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Brother and sister meet' })
  await expect(dialog.getByRole('list', { name: 'Children in this milestone' }).getByRole('img')).toHaveCount(2)
  await page.reload()
  await expect(page.getByRole('dialog', { name: 'Brother and sister meet' })).toBeVisible()

  // The next visit opens the family timeline again.
  await page.goto('/')
  await expect(page).toHaveURL(/\/all$/)
})

test('an administrator adds a milestone with a photo, and a reset brings back the sample data', async ({ page }, testInfo) => {
  const title = 'Picnic in the garden'
  await page.goto('/admin/events/new')
  const details = page.getByRole('region', { name: 'Milestone details' })
  await details.getByRole('textbox', { name: 'Title' }).fill(title)
  // A place the sample milestones already use: it is suggested after a few letters.
  await details.getByRole('button', { name: 'Location and notes' }).click()
  const location = details.getByRole('combobox', { name: 'Location' })
  await location.fill('victoria')
  const suggestions = page.getByRole('listbox', { name: /^Places of other milestones/ })
  await expect(suggestions.getByRole('option').first()).toHaveAccessibleName(/^Victoria Park/)
  await location.press('ArrowDown')
  await location.press('Enter')
  await expect(location).toHaveValue('Victoria Park')
  const children = details.getByRole('group', { name: 'Children' })
  await setPressed(children.getByRole('button', { name: 'Emma', exact: true }), true)
  await setPressed(children.getByRole('button', { name: 'Leo', exact: true }), true)
  await details.getByRole('group', { name: 'Categories' }).getByRole('button', { name: 'General' }).click()

  // The photo and the video are processed in the browser (thumbnail, size, colour) and kept in memory.
  const images = page.getByRole('region', { name: 'Photos and videos' })
  const chooser = page.waitForEvent('filechooser')
  await images.getByRole('button', { name: 'Add photos or videos' }).click()
  await (await chooser).setFiles([fixture('merienda.jpg'), fixture('paseo.webm')])
  const grid = images.getByRole('grid', { name: 'Milestone photos and videos' })
  await expect(grid.getByRole('row')).toHaveCount(2)
  await expect(images.getByRole('progressbar')).toHaveCount(0)
  await expect(grid.getByRole('row', { name: 'paseo' }).getByText('0:02')).toBeVisible()
  await expectAccessible(page, testInfo)

  await page.getByRole('button', { name: 'Save milestone' }).click()
  const toast = notifications(page).getByRole('status').filter({ hasText: `“${title}” was saved.` })
  await expect(toast).toBeVisible()
  await toast.getByRole('link', { name: 'View on the timeline' }).click()
  const dialog = page.getByRole('dialog', { name: title })
  await expect(dialog.getByText('Victoria Park')).toBeVisible()
  await expectLoaded(dialog.locator('img[alt="merienda"]'))
  await expect(dialog.locator('video[controls][aria-label="paseo"]')).toHaveAttribute('src', /^\/api\/media\/[0-9a-f-]{36}\/video$/)
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expectLoaded(eventLink(page, 'Emma', title).locator('img'))

  await page.getByRole('button', { name: /^User menu: / }).click()
  await page.getByRole('button', { name: 'Reset the demo' }).click()
  await expect(page).toHaveURL(/\/c\/emma$/)
  await expect(timeline(page, 'Emma').getByRole('link').first()).toBeVisible()
  await expect(eventLink(page, 'Emma', title)).toHaveCount(0)
})

test('a photo can be dragged past the edge of its row, which scrolls by itself', async ({ page }) => {
  await page.goto('/admin/events/new')
  const images = page.getByRole('region', { name: 'Photos and videos' })
  await expect(images.getByRole('button', { name: 'Add photos or videos' })).toBeVisible()
  const buffer = await readFile(fixture('merienda.jpg'))
  await page
    .locator('input[type="file"]')
    .setInputFiles(Array.from({ length: 10 }, (_, index) => ({ name: `photo ${index + 1}.jpg`, mimeType: 'image/jpeg', buffer })))
  const photos = images.getByRole('row')
  await expect(photos).toHaveCount(10)
  await expect(images.getByRole('progressbar')).toHaveCount(0)
  await expect(photos.last()).not.toBeInViewport()

  const grid = images.getByRole('grid')
  const [first, row] = [await photos.first().boundingBox(), await grid.boundingBox()]
  if (!first || !row) throw new Error('The photos have no size')
  const edge = row.x + row.width - 10
  const y = first.y + first.height / 3
  await page.mouse.move(first.x + first.width / 2, y)
  await page.mouse.down()
  await page.mouse.move(edge, y, { steps: 10 })
  await expect(async () => {
    await page.mouse.move(edge - 1, y)
    await page.mouse.move(edge, y)
    expect(await grid.evaluate((element) => element.scrollWidth - element.clientWidth - element.scrollLeft)).toBeLessThan(1)
  }).toPass()
  // Once the row has stopped, so that the photo lands after the last one.
  await page.mouse.move(edge - 1, y)
  await page.mouse.up()
  await expect(photos.last()).toHaveAccessibleName('photo 1')
  await expect(photos.first()).toHaveAccessibleName('photo 2')
})

test.describe('the milestone editor on a small phone', () => {
  // Every Pixel 7 option except the browser type, which can't change inside a file.
  const { defaultBrowserType: _browser, ...phone } = devices['Pixel 7']
  test.use({ ...phone, viewport: { width: 360, height: 760 } })

  /** `locator` is on the screen and nothing covers it (the bar of the save button floats over the form). */
  async function isClear(locator: Locator): Promise<boolean> {
    return locator.evaluate((element) => {
      const { left, top, bottom, width } = element.getBoundingClientRect()
      return [top + 1, bottom - 1].every((y) => element.contains(document.elementFromPoint(left + width / 2, y)))
    })
  }

  test('starts with the photos and fits the whole short form above the save button', async ({ page }) => {
    // Without the demo's welcome, which would cover the photos.
    await page.addInitScript(() => sessionStorage.setItem('timelife.demo.welcomed', '1'))
    await page.goto('/c/emma/new')
    const dialog = page.getByRole('dialog', { name: 'New milestone' })
    const title = dialog.getByRole('textbox', { name: 'Title' })
    await expect(title).toBeVisible()
    await waitForAnimations(page)
    for (const control of [
      dialog.getByRole('button', { name: 'Add photos or videos' }),
      title,
      dialog.getByRole('group', { name: 'Children' }).getByRole('button').last(),
      dialog.getByRole('button', { name: 'Show all' }),
      dialog.getByRole('button', { name: 'Location and notes' }),
      dialog.getByText('Still needed: title and category'),
      dialog.getByRole('button', { name: 'Save milestone' }),
    ]) {
      expect(await isClear(control), String(control)).toBe(true)
    }

    // A dozen photos slide in one row: the title does not go away.
    const names = ['amanecer.jpg', 'merienda.jpg', 'columpio.png']
    await page.locator('input[type="file"]').setInputFiles(Array.from({ length: 12 }, (_, index) => fixture(names[index % names.length])))
    await expect(dialog.getByRole('grid').getByRole('row')).toHaveCount(12)
    await expect(dialog.getByRole('progressbar')).toHaveCount(0)
    expect(await isClear(title)).toBe(true)
    await dialog.getByRole('button', { name: 'Show all (12)' }).click()
    expect(await isClear(title)).toBe(false)
  })

  test('leads to a file that failed at the far end of the row', async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem('timelife.demo.welcomed', '1'))
    await page.goto('/c/emma/new')
    const dialog = page.getByRole('dialog', { name: 'New milestone' })
    await expect(dialog.getByRole('button', { name: 'Add photos or videos' })).toBeVisible()
    const photo = { mimeType: 'image/jpeg', buffer: await readFile(fixture('merienda.jpg')) }
    await page.locator('input[type="file"]').setInputFiles([
      ...Array.from({ length: 6 }, (_, index) => ({ name: `photo ${index + 1}.jpg`, ...photo })),
      { name: 'report.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7') },
    ])
    const failed = dialog.getByRole('row', { name: 'report' })
    await expect(failed).toHaveCount(1)
    await expect(failed).not.toBeInViewport()
    await dialog.getByRole('button', { name: 'Review' }).tap()
    await expect(failed).toBeInViewport({ ratio: 0.95 })
    await expect(failed).toBeFocused()
  })

  test('the administration page starts with the photos too', async ({ page }) => {
    await page.goto('/admin/events/new')
    await expect(page.getByRole('button', { name: 'Add photos or videos' })).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('button', { name: 'Save milestone' })).toBeInViewport({ ratio: 1 })
  })
})

for (const [path, heading, content] of [
  ['/admin/events', 'Milestones', /^\d+ milestones/],
  ['/admin/categories', 'Categories', 'Language & communication'],
  ['/admin/children', 'Children', '2 children'],
  ['/admin/appearance', 'Colours & appearance', 'Year colours'],
  ['/admin/users', 'Users', 'Grandma Rose'],
  ['/admin/trash', 'Trash', 'The trash is empty'],
  ['/admin/backup', 'Import & export', /^\d+ milestones/],
] as const) {
  test(`${path} works with the sample data`, async ({ page }, testInfo) => {
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
    await expect(page.getByText(content).first()).toBeVisible()
    // The users page dims disabled accounts below the contrast minimum (the demo has one); the
    // real-server a11y suite has no disabled account, so this is checked here for the others only.
    await expectAccessible(page, testInfo, path === '/admin/users' ? '[data-disabled="true"]' : undefined)
  })
}
