import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { InvokeChannel, InvokeMap } from '../../src/shared/ipc'
import type { Clip } from '../../src/shared/types'
import { startBotService, type BotService } from '../helpers/botService'
import { GUILD, startFakeDiscord, type FakeDiscord } from '../helpers/fakeDiscord'

let home: string
let discord: FakeDiscord
/** The real code of the bot, talking to the pretend Discord */
let bot: BotService
let app: ElectronApplication | undefined

test.beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'clipline-e2e-'))
  discord = await startFakeDiscord({ appId: 'test-client' })
  bot = await startBotService(discord)
  await bot.store.setChannel(GUILD, discord.channelId, 'clips')
})
test.afterEach(async () => {
  await app?.close()
  app = undefined
  await bot.close()
  await discord.close()
  await rm(home, { recursive: true, force: true })
})

async function launch(env: Record<string, string> = {}): Promise<Page> {
  app = await _electron.launch({
    args: ['.'],
    env: {
      ...(process.env as Record<string, string>),
      CLIPLINE_FAKE_ENGINE: '1',
      CLIPLINE_DATA_DIR: join(home, 'data'),
      CLIPLINE_TEST_DISCORD_API: discord.apiBase,
      CLIPLINE_TEST_DISCORD_AUTHORIZE: discord.authorizeUrl,
      CLIPLINE_TEST_BOT_SERVICE: bot.url,
      ...env,
    },
  })
  // Stand in for the person approving in their browser: follow the sign-in link straight away.
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (url: string) => {
      ;(globalThis as { opened?: string[] }).opened = [...((globalThis as { opened?: string[] }).opened ?? []), url]
      if (url.includes('response_type=code')) void fetch(url)
    }
  })
  return app.firstWindow()
}

/** Calls the main process exactly as the interface does. */
async function call<C extends InvokeChannel>(page: Page, channel: C, ...args: Parameters<InvokeMap[C]>): Promise<ReturnType<InvokeMap[C]>> {
  const reply = await page.evaluate(([name, values]) => window.clipline!.invoke(name as never, ...(values as never)), [channel, args] as const)
  if (!reply.ok) throw new Error(`${reply.error.code}: ${reply.error.message}`)
  return reply.value as ReturnType<InvokeMap[C]>
}

/** The clips that arrived in Discord, by channel */
const posted = (channel = discord.channelId) => discord.received.filter(({ kind, target, status }) => kind === 'file' && target === channel && status === 200)
const clipOf = async (page: Page, id: string): Promise<Clip | undefined> => (await call(page, 'library:list', {})).find((clip) => clip.id === id)
const isUploaded = (page: Page, id: string) => expect.poll(async () => (await clipOf(page, id))?.upload.state, { timeout: 15_000 }).toBe('uploaded')

async function skipSetup(page: Page, extra: Parameters<InvokeMap['settings:update']>[0] = {}): Promise<void> {
  await call(page, 'settings:update', { setupComplete: true, clipLengthSec: 5, saveFolder: join(home, 'clips'), playSound: false, ...extra })
  await expect(page.getByRole('button', { name: /^Save clip/ })).toBeVisible()
}

test('saves a clip, lists it, plays it and keeps it after a restart', async () => {
  let page = await launch()
  await skipSetup(page)
  await page.getByRole('switch', { name: 'Clipping' }).click()
  await expect(page.getByRole('switch', { name: 'Clipping' })).toBeChecked()
  await page.waitForTimeout(2500)
  await page.getByRole('button', { name: /^Save clip/ }).click()
  await expect.poll(async () => (await call(page, 'library:list', {})).length, { timeout: 15_000 }).toBe(1)

  const [clip] = await call(page, 'library:list', {})
  expect(clip!.durationMs).toBeGreaterThan(1500)
  expect(clip!.hasThumbnail).toBe(true)
  expect(clip!.upload.state).toBe('none')
  expect(discord.received).toHaveLength(0)
  expect(await readdir(join(home, 'clips'))).toHaveLength(1)

  // The page can load, play and seek the file through the clip:// address.
  const played = await page.evaluate(async (id) => {
    const video = document.createElement('video')
    video.src = `clip://video/${id}`
    await new Promise((done, fail) => {
      video.oncanplay = done
      video.onerror = () => fail(new Error(video.error?.message))
    })
    video.currentTime = video.duration / 2
    await new Promise((done) => (video.onseeked = done))
    return { width: video.videoWidth, at: video.currentTime }
  }, clip!.id)
  expect(played.width).toBeGreaterThan(0)
  expect(played.at).toBeGreaterThan(0.5)

  await app!.close()
  page = await launch()
  await expect.poll(async () => (await call(page, 'library:list', {})).map((c) => c.id)).toEqual([clip!.id])
})

test('signs in with Discord and posts through the bot only while auto-upload is on', async () => {
  let page = await launch()
  await skipSetup(page)
  const connection = await call(page, 'discord:connect')
  expect(connection).toMatchObject({ status: 'ok', name: 'Robin', mainId: GUILD, servers: [{ name: 'Friday Night Squad', channel: 'clips', problem: null }] })

  await app!.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows()[0]!.emit('focus'))

  await call(page, 'engine:setClipping', true)
  await page.waitForTimeout(1500)
  await call(page, 'engine:saveClip')
  await page.waitForTimeout(800)
  expect(posted()).toHaveLength(0)
  // Coming back from the browser does not ask for the servers again.
  expect(discord.received.filter(({ target }) => target === '/users/@me/guilds')).toHaveLength(1)

  await call(page, 'settings:update', { autoUpload: true })
  const clip = await call(page, 'engine:saveClip')
  await isUploaded(page, clip.id)
  expect(posted()).toHaveLength(1)
  expect(posted()[0]!.content).toMatch(/\n-# Clip by <@200000000000000001>$/)
  expect(posted()[0]!.file!.size).toBe((await stat(clip.filePath)).size)

  const states = (await call(page, 'library:list', {})).map((c) => c.upload.state).sort()
  expect(states).toEqual(['none', 'uploaded']) // the older clip was not posted behind the person's back

  // After a restart nobody has to sign in again, not even when the sign-in has run out meanwhile.
  await app!.close()
  discord.expireSignIns()
  page = await launch()
  await call(page, 'uploads:enqueue', clip.id)
  await expect.poll(() => posted().length, { timeout: 15_000 }).toBe(2)
})

test('sends clips to the server that was chosen, and says so when one stops working', async () => {
  const [other, otherChannel] = ['300000000000000001', '300000000000000002']
  discord.bot.servers.set(other, 'Study group')
  discord.bot.members.set(`${other}/${discord.person.id}`, {})
  discord.bot.channels.set(otherChannel, 'ok')
  await bot.store.setChannel(other, otherChannel, 'highlights')

  const page = await launch()
  await skipSetup(page, { showNotifications: false })
  expect((await call(page, 'discord:connect')).mainId).toBeNull()
  const [first, second, third] = await saveClips(page, 3)
  await expect(call(page, 'uploads:enqueue', first!.id)).rejects.toThrow('not_connected')

  await call(page, 'discord:setMain', GUILD)
  await call(page, 'uploads:enqueue', first!.id)
  await isUploaded(page, first!.id)
  await call(page, 'uploads:enqueue', second!.id, { serverId: other, message: 'For you' })
  await isUploaded(page, second!.id)
  expect([posted().length, posted(otherChannel).length]).toEqual([1, 1])
  expect(posted(otherChannel)[0]!.content).toMatch(/^For you\n/)
  expect((await clipOf(page, second!.id))!.upload.server).toEqual({ id: other, name: 'Study group' })

  // Somebody deletes the channel. The other server goes on as before.
  discord.bot.channels.delete(otherChannel)
  await call(page, 'uploads:enqueue', third!.id, { serverId: other })
  await expect.poll(async () => (await clipOf(page, third!.id))?.upload.error, { timeout: 15_000 }).toBe('no_channel')
  await call(page, 'uploads:enqueue', third!.id, { serverId: GUILD })
  await isUploaded(page, third!.id)
})

test('moves over from the single channel of version 0.3.0, once somebody signs in', async () => {
  let page = await launch()
  await skipSetup(page, { autoUpload: true })
  const { id, token, guildId, channelId } = discord.hook
  const old = JSON.stringify({ hook: { id, token, guildId, channelId }, label: 'Friends', status: 'ok', connectedAt: 5 })
  const secret = await app!.evaluate(({ safeStorage }, text) => safeStorage.encryptString(text).toString('base64'), old)
  await app!.close()
  await writeFile(join(home, 'data', 'secrets.json'), JSON.stringify({ discord: secret }))

  page = await launch()
  const news = page.getByRole('dialog', { name: 'Sharing on Discord has changed' })
  await expect(news).toBeVisible()
  expect((await call(page, 'discord:get'))?.status).toBe('moved')
  expect((await call(page, 'settings:get')).autoUpload).toBe(false)
  expect(discord.webhooks.size).toBe(1)

  await news.getByRole('button', { name: 'Sign in with Discord' }).click()
  await expect(page.getByText('Signed in as Robin')).toBeVisible()
  await expect(page.getByText('Friday Night Squad').first()).toBeVisible()
  await expect.poll(() => discord.webhooks.size).toBe(0)
  expect((await call(page, 'settings:get')).autoUpload).toBe(false)
})

test('stops posting for somebody who leaves the server', async () => {
  const page = await launch()
  await skipSetup(page, { showNotifications: false })
  await call(page, 'discord:connect')
  const [clip] = await saveClips(page, 1)
  discord.bot.members.clear()
  await call(page, 'uploads:enqueue', clip!.id)
  await expect.poll(async () => (await clipOf(page, clip!.id))?.upload.error, { timeout: 15_000 }).toBe('not_allowed')
  expect(posted()).toHaveLength(0)
})

test('keeps a clip that is too big, says so, and uploads it once trimmed', async () => {
  const page = await launch({ CLIPLINE_FAKE_CLIP_MB: '27' })
  await skipSetup(page, { showNotifications: false })
  await call(page, 'discord:connect')
  await call(page, 'settings:update', { autoUpload: true })
  await call(page, 'engine:setClipping', true)
  await page.waitForTimeout(5500)
  const clip = await call(page, 'engine:saveClip')

  await expect(page.getByText(/too big for Discord/i).first()).toBeVisible({ timeout: 15_000 })
  const saved = (await call(page, 'library:list', {})).find((c) => c.id === clip.id)!
  expect(saved.upload.state).toBe('too_big')
  expect((await stat(saved.filePath)).size).toBeGreaterThan(20 * 1024 * 1024)
  expect(posted()).toHaveLength(0)

  const trimmed = await call(page, 'library:trim', clip.id, saved.durationMs - 2000, saved.durationMs)
  await call(page, 'uploads:enqueue', trimmed.id)
  await isUploaded(page, trimmed.id)
})

/** Saves clips one after another and returns them, newest last. */
async function saveClips(page: Page, count: number): Promise<Clip[]> {
  await call(page, 'engine:setClipping', true)
  await page.waitForTimeout(2500)
  const clips: Clip[] = []
  for (let i = 0; i < count; i++) clips.push(await call(page, 'engine:saveClip'))
  return clips
}
const fileNames = async (): Promise<string[]> => (await readdir(join(home, 'clips'))).sort()

test('deleting asks once, also removes the file, can be undone, and can stay quiet for 24 hours', async () => {
  const page = await launch()
  await skipSetup(page, { deleteForGood: true })
  await saveClips(page, 3)
  expect(await fileNames()).toHaveLength(3)

  await page.getByRole('button', { name: 'Library' }).click()
  const tiles = page.locator('[data-clip]')
  await expect(tiles).toHaveCount(3)
  const deleteFirst = async (): Promise<void> => {
    await tiles.first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Delete' }).click()
  }
  await deleteFirst()
  const question = page.getByRole('dialog', { name: 'Delete this clip?' })
  await expect(question).toContainText('deleted from your clips folder')
  await question.getByRole('button', { name: 'Cancel' }).click()
  await expect(tiles).toHaveCount(3)

  await deleteFirst()
  await question.getByRole('checkbox', { name: /24 hours/ }).check()
  await question.getByRole('button', { name: 'Delete clip' }).click()
  await expect(tiles).toHaveCount(2)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(tiles).toHaveCount(3)
  expect(await fileNames()).toHaveLength(3)

  // No question any more, and this time it stays deleted.
  await deleteFirst()
  await expect(question).toBeHidden()
  await expect(tiles).toHaveCount(2)
  await expect.poll(fileNames, { timeout: 20_000 }).toHaveLength(2)
})

test('posts nothing while uploads are paused for the session, not even afterwards', async () => {
  const page = await launch()
  await skipSetup(page, { autoUpload: true })
  await call(page, 'discord:connect')
  // The yes was not about this server, so it has to be given again.
  await expect.poll(async () => (await call(page, 'settings:get')).autoUpload).toBe(false)
  await call(page, 'settings:update', { autoUpload: true })
  await call(page, 'uploads:pause', true)
  const [quiet] = await saveClips(page, 1)
  await call(page, 'uploads:pause', false)
  await page.waitForTimeout(1000)
  expect(posted()).toHaveLength(0)
  const loud = await call(page, 'engine:saveClip')
  await isUploaded(page, loud.id)
  expect((await clipOf(page, quiet!.id))!.upload.state).toBe('none')
  expect(posted()).toHaveLength(1)
})

test('makes screenshots, marked recordings, edited copies, joined videos and collections', async () => {
  const page = await launch()
  await skipSetup(page, { separateTracks: true })
  const [first, second] = await saveClips(page, 2)
  expect(first!.audioTracks).toBe(3)

  const picture = await call(page, 'engine:screenshot')
  expect(picture).toMatchObject({ kind: 'screenshot', durationMs: 0 })
  expect(picture.width).toBeGreaterThan(0)

  await call(page, 'engine:setRecording', true)
  await page.waitForTimeout(1500)
  expect(await call(page, 'engine:addMarker')).toBe(1)
  await page.waitForTimeout(800)
  const recording = (await call(page, 'engine:setRecording', false))!
  expect(recording.markers).toHaveLength(1)
  expect(recording.markers[0]).toBeGreaterThan(1000)
  expect(recording.markers[0]).toBeLessThan(recording.durationMs)

  const middle = { parts: [{ startMs: 200, endMs: 700 }, { startMs: 1200, endMs: 1900 }], speed: 1, volumes: [1, 0.5, 0], crop: { aspect: '9:16' as const, x: 0.5, y: 0.5 }, overlay: null }
  const edited = (await call(page, 'edit:export', 'job-1', first!.id, middle, { format: 'mp4', maxBytes: null, maxHeight: null, fps: null, to: 'library' })) as Clip
  expect(edited).toMatchObject({ kind: 'trim', sourceClipId: first!.id, audioTracks: 1 })
  expect(edited.height).toBeGreaterThan(edited.width)
  expect(Math.abs(edited.durationMs - 1200)).toBeLessThan(200)

  const joined = await call(page, 'edit:combine', 'job-2', [first!.id, second!.id])
  expect(Math.abs(joined.durationMs - first!.durationMs - second!.durationMs)).toBeLessThan(300)

  const best = await call(page, 'collections:create', 'Best of')
  await call(page, 'collections:put', best.id, [first!.id, joined.id], true)
  await call(page, 'collections:remove', best.id)
  expect((await call(page, 'library:list', {})).every((clip) => clip.collectionIds.length === 0)).toBe(true)
  expect(await call(page, 'library:list', {})).toHaveLength(6)
})

test('restores an earlier copy of the settings', async () => {
  const page = await launch()
  await skipSetup(page, { theme: 'light' })
  const [copy] = await call(page, 'settings:backups')
  await call(page, 'settings:update', { theme: 'black', clipLengthSec: 60 })
  const back = await call(page, 'settings:restore', copy!.id)
  expect(back.setupComplete).toBe(true)
  expect(back.theme).not.toBe('black')
  await expect(page.locator('html')).toHaveAttribute('data-theme', back.theme)
  expect((await call(page, 'settings:backups')).length).toBeGreaterThan(1)
})

test('starts with Glacier, keeps a chosen palette after a restart and shows no sample content', async () => {
  let page = await launch()
  await skipSetup(page)
  const html = page.locator('html')
  const frame = (): Promise<string> => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBackgroundColor().toLowerCase())
  await expect(html).toHaveAttribute('data-accent', 'glacier')
  await expect(html).not.toHaveAttribute('data-demo')
  expect(await page.locator('img[src*="mock"]').count()).toBe(0)
  expect(await call(page, 'library:list', {})).toEqual([])

  const open = async (): Promise<void> => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: 'Appearance & app' }).click()
  }
  await open()
  const backgrounds = new Set<string>()
  for (const [name, accent] of [['Apex', 'apex'], ['Velvet', 'velvet'], ['Original mint', 'green'], ['Glacier', 'glacier'], ['Afterglow', 'afterglow']] as const) {
    await page.getByRole('radio', { name }).click()
    await expect(html).toHaveAttribute('data-accent', accent)
    await expect.poll(async () => (await call(page, 'settings:get')).accent).toBe(accent)
    backgrounds.add(await page.locator('main').evaluate((main) => getComputedStyle(main).backgroundColor))
  }
  expect(backgrounds.size).toBe(5)
  await expect.poll(frame).toContain('181421')

  await app!.close()
  page = await launch()
  await expect(page.locator('html')).toHaveAttribute('data-accent', 'afterglow')
  expect(await frame()).toContain('181421')
})

test('shows a screen, a window or a scene in clips, whichever is picked, and leaves the scenes alone', async () => {
  let page = await launch()
  await skipSetup(page)
  const before = await call(page, 'scenes:get')
  const source = page.getByRole('button', { name: /^Source: / })
  const choose = async (name: RegExp): Promise<void> => {
    await source.click()
    await page.getByRole('radio', { name }).click()
  }
  await expect(source).toHaveAccessibleName(/Main/)
  await choose(/^Test game/)
  await expect(source).toHaveAccessibleName(/Test game/)
  // A click right after closing belongs to the closing.
  await page.waitForTimeout(300)
  await source.click()
  await expect(page.getByRole('radio', { checked: true })).toHaveAccessibleName(/^Test game/)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  await choose(/^Second test display/)
  await expect(source).toHaveAccessibleName(/Second test display/)
  expect((await call(page, 'scenes:get')).scenes).toEqual(before.scenes)

  await app!.close()
  page = await launch()
  const again = page.getByRole('button', { name: /^Source: / })
  await expect(again).toHaveAccessibleName(/Second test display/)

  // The Scenes page says that no scene is in clips, and brings one back.
  await page.getByRole('button', { name: 'Scenes', exact: true }).click()
  await expect(page.getByText('Clips show Second test display right now, not a scene.')).toBeVisible()
  await page.getByRole('button', { name: 'Use this scene' }).click()
  await expect.poll(async () => (await call(page, 'scenes:get')).quick).toBeNull()
  await page.getByRole('button', { name: 'Capture', exact: true }).click()
  await expect(again).toHaveAccessibleName(/Main/)
})

test('goes on clipping without its window, and opens a new one at the clip that was asked for', async () => {
  const page = await launch()
  await skipSetup(page, { closeToTray: true })
  await page.getByRole('switch', { name: 'Clipping' }).click()
  await expect(page.getByRole('switch', { name: 'Clipping' })).toBeChecked()
  // What happens by itself a minute after the window was closed
  await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.destroy())
  await expect.poll(() => app!.windows().length).toBe(0)

  const opened = app!.waitForEvent('window')
  await app!.evaluate(({ app: main }) => void main.emit('activate'))
  const next = await opened
  await expect(next.getByRole('switch', { name: 'Clipping' })).toBeChecked()
  await next.waitForTimeout(1500)
  await next.getByRole('button', { name: /^Save clip/ }).click()
  await expect.poll(async () => (await call(next, 'library:list', {})).length, { timeout: 15_000 }).toBe(1)
  expect(await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
})
