import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotClient, DiscordService, Library, SendResult, SettingsStore, UploadQueue } from '../../src/main/contracts'
import { createUploadQueue } from '../../src/main/discord/uploadQueue'
import { Emitter } from '../../src/main/emitter'
import { DISCORD_LIMIT_BYTES, MIB } from '@shared/constants'
import type { Clip, ClipUpload, DiscordConnection, DiscordServer, Settings } from '@shared/types'

/* ---------- Stand-ins for the other modules ---------- */

const TOKEN = 'secret-token'
const NONE: ClipUpload = { state: 'none', progress: 0, error: null, messageUrl: null, uploadedAt: null, server: null }
/** The main server, and another one */
const [FRIENDS, STUDY] = [{ id: '10', name: 'Friends' }, { id: '11', name: 'Study group' }]
const server = (place: typeof FRIENDS, problem: DiscordServer['problem'] = null): DiscordServer => ({ ...place, channel: 'clips', channelUrl: null, problem })
const SECOND = 1000
const MINUTE = 60 * SECOND

function fakeLibrary() {
  const clips = new Map<string, Clip>()
  const upserted = new Emitter<[Clip]>()
  const removed = new Emitter<[string]>()
  const updates: { id: string; patch: Partial<ClipUpload> }[] = []
  const library = {
    get: (id: string) => clips.get(id) ?? null,
    list: () => [...clips.values()].sort((a, b) => b.createdAt - a.createdAt),
    setUpload(id: string, patch: Partial<ClipUpload>) {
      const clip = clips.get(id)
      if (!clip) throw new Error('no such clip')
      const next = { ...clip, upload: { ...clip.upload, ...patch } }
      clips.set(id, next)
      updates.push({ id, patch })
      upserted.emit(next)
      return next
    },
    onUpserted: upserted.on,
    onRemoved: removed.on,
  } as unknown as Library
  return {
    library,
    clips,
    updates,
    remove(id: string) {
      clips.delete(id)
      removed.emit(id)
    },
  }
}

interface Call {
  token: string
  serverId: string
  file: { path: string; name: string; message: string }
  signal: AbortSignal
  progress: (fraction: number) => void
  reply: (result: SendResult) => void
}

/** Every upload waits until the test answers it with reply(). */
function fakeBot() {
  const calls: Call[] = []
  let ignoreAbort = false
  let active = 0
  let mostAtOnce = 0
  const bot = {
    sendClip(token, serverId, file, { signal, onProgress }) {
      mostAtOnce = Math.max(mostAtOnce, ++active)
      return new Promise<SendResult>((resolve, reject) => {
        const settle = (finish: () => void) => () => {
          active--
          finish()
        }
        calls.push({ token, serverId, file, signal, progress: onProgress, reply: (result) => settle(() => resolve(result))() })
        signal.addEventListener('abort', () => {
          if (!ignoreAbort) settle(() => reject(new DOMException('stopped', 'AbortError')))()
        })
      })
    },
  } as BotClient
  return {
    bot,
    calls,
    /** As when Discord has already accepted the file by the time the upload is aborted */
    ignoreAborts: () => void (ignoreAbort = true),
    mostAtOnce: () => mostAtOnce,
  }
}

function fakeDiscord() {
  let changed = new Emitter<[DiscordConnection | null]>()
  const signedIn = (): DiscordConnection => ({ name: 'Ana', status: 'ok', connectedAt: 0, servers: [server(FRIENDS), server(STUDY)], mainId: FRIENDS.id })
  let connection: DiscordConnection | null = signedIn()
  let token = TOKEN
  let renewed: string | null = null
  const set = (next: DiscordConnection | null): void => {
    connection = next
    changed.emit(next)
  }
  const discord = {
    connection: () => connection,
    access: vi.fn<DiscordService['access']>(async (refused) => {
      if (connection?.status === 'ok' && refused === token) {
        if (renewed) token = renewed
        else set({ ...connection, status: 'revoked' })
      }
      return connection?.status === 'ok' ? { ok: true, token } : { ok: false, reason: 'revoked' }
    }),
    markRevoked: vi.fn(() => connection?.status === 'ok' && set({ ...connection, status: 'revoked' })),
    markServer: vi.fn<DiscordService['markServer']>((id, problem) =>
      set({ ...connection!, servers: connection!.servers.map((entry) => (entry.id === id ? { ...entry, problem } : entry)) })),
    onChange: (listener: (connection: DiscordConnection | null) => void) => changed.on(listener),
  }
  return {
    discord: discord as unknown as DiscordService & typeof discord,
    dropListeners: () => void (changed = new Emitter()),
    /** Signs in, or again. Clips are then posted with this token */
    connect(next = TOKEN) {
      token = next
      set(signedIn())
    },
    disconnect: () => set(null),
    /** News from the service about the connection */
    change: (patch: Partial<DiscordConnection>) => set({ ...connection!, ...patch }),
    /** Discord ends the sign-in early, but renews it when asked */
    renewTo: (next: string) => void (renewed = next),
  }
}

function fakeSettings() {
  let changed = new Emitter<[Settings, Settings]>()
  let current = { autoUpload: true, discordLimit: 'standard', uploadMessage: '{title}' } as Settings
  return {
    dropListeners: () => void (changed = new Emitter()),
    get: () => current,
    defaults: () => current,
    replace: () => current,
    update(patch: Partial<Settings>) {
      const previous = current
      current = { ...current, ...patch } as Settings
      changed.emit(current, previous)
      return current
    },
    onChange: (listener: (next: Settings, previous: Settings) => void) => changed.on(listener),
  } satisfies SettingsStore & { dropListeners: () => void }
}

/* ---------- Test set-up ---------- */

let folder: string
let lib: ReturnType<typeof fakeLibrary>
let web: ReturnType<typeof fakeBot>
let dis: ReturnType<typeof fakeDiscord>
let settings: ReturnType<typeof fakeSettings>
let missing: Set<string>
let logged: unknown[]
let queue: UploadQueue
let tooBig: [string, number][]
let uploaded: string[]
let failed: string[]
let made: number

function openQueue(): UploadQueue {
  const opened = createUploadQueue({
    library: lib.library,
    bot: web.bot,
    discord: dis.discord,
    settings,
    log: (...entry) => void logged.push(entry),
    file: join(folder, 'by-hand.json'),
    fileSize: async (path) => {
      const clip = [...lib.clips.values()].find((item) => item.filePath === path)
      return !clip || missing.has(clip.id) ? null : clip.sizeBytes
    },
  })
  opened.onTooBig((clip, limit) => tooBig.push([clip.id, limit]))
  opened.onUploaded((clip) => uploaded.push(clip.id))
  opened.onFailed((clip) => failed.push(clip.id))
  return opened
}

/** The app disappears without stop(), then opens again: only the library and the small file remain. */
function crashAndReopen(): void {
  vi.clearAllTimers()
  dis.dropListeners()
  settings.dropListeners()
  web = fakeBot()
  queue = openQueue()
}

function clip(id: string, extra: Partial<Clip> = {}): Clip {
  const item = {
    id, kind: 'clip', title: id, app: null, filePath: join(folder, `${id}.mp4`), createdAt: ++made, sizeBytes: 10 * MIB, durationMs: 30_000,
    upload: NONE, ...extra,
  } as Clip
  lib.clips.set(id, item)
  return item
}

const settle = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
const upload = (id: string): ClipUpload => lib.clips.get(id)!.upload
const state = (id: string): string => upload(id).state
const sent = (): string[] => web.calls.map((call) => call.file.name.replace('.mp4', ''))
const last = (): Call => web.calls.at(-1)!
const accepted = (messageId = '30'): SendResult => ({ ok: true, messageId, channelId: '20' })
const refused = (reason: Exclude<Extract<SendResult, { ok: false }>['reason'], 'rate_limited'>): SendResult => ({ ok: false, reason, detail: 'x' })
const slowDown = (retryAfterMs: number): SendResult => ({ ok: false, reason: 'rate_limited', retryAfterMs, detail: 'x' })
async function answer(result: SendResult): Promise<void> {
  last().reply(result)
  await settle()
}

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 })
  folder = mkdtempSync(join(tmpdir(), 'upload-queue-'))
  lib = fakeLibrary()
  web = fakeBot()
  dis = fakeDiscord()
  settings = fakeSettings()
  missing = new Set()
  logged = []
  tooBig = []
  uploaded = []
  failed = []
  made = 0
  queue = openQueue()
})

afterEach(() => {
  vi.useRealTimers()
  rmSync(folder, { recursive: true, force: true })
})

/* ---------- Tests ---------- */

describe('auto-upload switch', () => {
  it('on: queues a new clip and posts it', async () => {
    queue.start()
    expect(queue.offer(clip('a')).upload.state).toBe('queued')
    await settle()
    expect(state('a')).toBe('uploading')
    await answer(accepted())
    expect(upload('a')).toEqual({
      state: 'uploaded', progress: 1, error: null, uploadedAt: 1_000_000,
      messageUrl: 'https://discord.com/channels/10/20/30', server: FRIENDS,
    })
    expect(last()).toMatchObject({ token: TOKEN, serverId: FRIENDS.id })
    expect(uploaded).toEqual(['a'])
  })

  it('off: leaves a new clip alone, and turning it on later does not post it', async () => {
    settings.update({ autoUpload: false })
    queue.start()
    expect(queue.offer(clip('a')).upload.state).toBe('none')
    settings.update({ autoUpload: true })
    await settle(10 * MINUTE)
    expect(state('a')).toBe('none')
    expect(web.calls).toHaveLength(0)
  })

  it('never uploads anything but clips by itself, but does by hand', async () => {
    queue.start()
    for (const kind of ['recording', 'trim', 'import', 'screenshot'] as const) {
      expect(queue.offer(clip(kind, { kind })).upload.state).toBe('none')
    }
    clip('rec', { kind: 'recording', filePath: join(folder, 'rec.mkv') })
    await settle()
    expect(web.calls).toHaveLength(0)
    queue.enqueue('rec')
    queue.enqueue('screenshot')
    await settle()
    await answer(accepted())
    expect(sent().sort()).toEqual(['rec.mkv', 'screenshot'])
  })

  it('does not post a clip again when it is offered twice', async () => {
    queue.start()
    queue.offer(clip('a'))
    await settle()
    await answer(accepted())
    queue.offer(lib.clips.get('a')!)
    await settle()
    expect(sent()).toEqual(['a'])
  })

  it('turned off during an upload: that one finishes, the rest wait until it is on again', async () => {
    queue.start()
    queue.offer(clip('a'))
    queue.offer(clip('b'))
    await settle()
    settings.update({ autoUpload: false })
    await settle()
    expect(last().signal.aborted).toBe(false)
    await answer(accepted())
    expect(state('a')).toBe('uploaded')
    await settle(10 * MINUTE)
    expect(state('b')).toBe('queued')
    expect(sent()).toEqual(['a'])

    settings.update({ autoUpload: true })
    await settle()
    expect(sent()).toEqual(['a', 'b'])
  })

  it('off: clips queued by hand still upload, and an automatic one can be promoted by hand', async () => {
    queue.start()
    queue.offer(clip('a'))
    queue.offer(clip('b'))
    queue.offer(clip('c'))
    await settle()
    settings.update({ autoUpload: false })
    await answer(accepted())
    queue.enqueue('c')
    await settle()
    await answer(accepted())
    await settle(MINUTE)
    expect(sent()).toEqual(['a', 'c'])
    expect(state('b')).toBe('queued')
  })

  it('off: an automatic clip that hits a problem waits, unless it was asked for by hand meanwhile', async () => {
    queue.start()
    queue.offer(clip('a'))
    await settle()
    settings.update({ autoUpload: false })
    await answer(refused('offline'))
    await settle(10 * MINUTE)
    expect(sent()).toEqual(['a'])

    settings.update({ autoUpload: true })
    await settle()
    settings.update({ autoUpload: false })
    expect(state('a')).toBe('uploading')
    queue.enqueue('a')
    await answer(refused('offline'))
    await settle(10 * SECOND)
    expect(sent()).toEqual(['a', 'a', 'a'])
  })
})

describe('pausing', () => {
  it('never posts what was saved meanwhile, not even after unpausing or a restart', async () => {
    const states: boolean[] = []
    queue.onState(({ paused }) => states.push(paused))
    queue.start()
    expect(queue.state()).toEqual({ paused: false })
    expect(queue.pause(true)).toEqual({ paused: true })
    queue.pause(true)
    expect(queue.offer(clip('a')).upload.state).toBe('none')
    expect(queue.offer(clip('huge', { sizeBytes: 27 * MIB })).upload.state).toBe('none')
    queue.pause(false)
    expect(states).toEqual([true, false])
    await settle(10 * MINUTE)
    crashAndReopen()
    queue.start()
    await settle(10 * MINUTE)
    expect(web.calls).toHaveLength(0)
    expect(tooBig).toEqual([])
    expect(queue.offer(clip('b')).upload.state).toBe('queued')
  })

  it('finishes the upload in progress, and what was waiting before goes on afterwards', async () => {
    queue.start()
    queue.offer(clip('a'))
    queue.offer(clip('b'))
    await settle()
    queue.pause(true)
    expect(last().signal.aborted).toBe(false)
    await answer(accepted())
    settings.update({ autoUpload: false })
    settings.update({ autoUpload: true })
    await settle(10 * MINUTE)
    expect(sent()).toEqual(['a'])
    expect(state('b')).toBe('queued')
    queue.pause(false)
    await settle()
    expect(sent()).toEqual(['a', 'b'])
  })

  it('does not stop uploads by hand', async () => {
    queue.start()
    queue.offer(clip('waiting'))
    queue.offer(clip('chosen'))
    queue.pause(true)
    clip('new')
    queue.enqueue('new')
    queue.enqueue('chosen')
    await settle()
    await answer(accepted())
    await answer(accepted())
    await settle(MINUTE)
    expect(sent().sort()).toEqual(['chosen', 'new'])
  })

  it('ends when the app closes', async () => {
    queue.start()
    queue.pause(true)
    await queue.stop()
    crashAndReopen()
    expect(queue.state()).toEqual({ paused: false })
  })
})

describe('order', () => {
  it('sends one at a time, oldest first, by-hand ones before automatic ones', async () => {
    const [a, b, c, d, e] = ['a', 'b', 'c', 'd', 'e'].map((id) => clip(id))
    queue.offer(b!)
    queue.offer(a!)
    queue.offer(c!)
    queue.enqueue(e!.id)
    queue.enqueue(d!.id)
    queue.start()
    for (let i = 0; i < 5; i++) {
      await settle()
      await answer(accepted())
    }
    expect(sent()).toEqual(['d', 'e', 'a', 'b', 'c'])
    expect(web.mostAtOnce()).toBe(1)
  })
})

describe('too big for Discord', () => {
  const limit = DISCORD_LIMIT_BYTES.standard

  it('is reported at once, without uploading, when offered or queued by hand', async () => {
    queue.start()
    expect(queue.offer(clip('a', { sizeBytes: 27 * MIB })).upload.state).toBe('too_big')
    clip('b', { sizeBytes: 30 * MIB })
    expect(queue.enqueue('b').upload.state).toBe('too_big')
    await settle()
    expect(tooBig).toEqual([['a', limit], ['b', limit]])
    expect(web.calls).toHaveLength(0)
  })

  it('says nothing about size when the clip would not have been uploaded anyway', () => {
    settings.update({ autoUpload: false })
    queue.start()
    expect(queue.offer(clip('a', { sizeBytes: 27 * MIB })).upload.state).toBe('none')
    expect(tooBig).toEqual([])
  })

  it('keeps 8 KB free for the rest of the request', async () => {
    queue.start()
    queue.offer(clip('over', { sizeBytes: limit - 8 * 1024 + 1 }))
    queue.offer(clip('exact', { sizeBytes: limit - 8 * 1024 }))
    await settle()
    expect(state('over')).toBe('too_big')
    expect(sent()).toEqual(['exact'])
  })

  it('checks again just before sending', async () => {
    settings.update({ discordLimit: 'level2' })
    queue.offer(clip('a', { sizeBytes: 30 * MIB }))
    settings.update({ discordLimit: 'standard' })
    queue.start()
    await settle()
    expect(state('a')).toBe('too_big')
    expect(tooBig).toEqual([['a', limit]])
    expect(web.calls).toHaveLength(0)
  })

  it('believes Discord, and names the limit that really applies', async () => {
    settings.update({ discordLimit: 'level2' })
    queue.start()
    queue.offer(clip('a', { sizeBytes: 30 * MIB }))
    await settle()
    await answer(refused('too_big'))
    queue.offer(clip('b', { sizeBytes: 15 * MIB }))
    await settle()
    await answer(refused('too_big'))
    expect(tooBig).toEqual([['a', limit], ['b', DISCORD_LIMIT_BYTES.level2]])
    expect([state('a'), state('b')]).toEqual(['too_big', 'too_big'])
  })

  it('can be uploaded by hand after the limit is raised', async () => {
    queue.start()
    queue.offer(clip('a', { sizeBytes: 30 * MIB }))
    settings.update({ discordLimit: 'level2' })
    await settle(MINUTE)
    expect(state('a')).toBe('too_big')
    queue.enqueue('a')
    await settle()
    await answer(accepted())
    expect(state('a')).toBe('uploaded')
  })
})

describe('problems', () => {
  it('offline: keeps trying with longer waits, up to 5 minutes, without giving up', async () => {
    queue.start()
    queue.offer(clip('a'))
    await settle()
    for (const seconds of [5, 10, 20, 40, 80, 160, 300, 300, 300]) {
      const tries = web.calls.length
      await answer(refused('offline'))
      expect(upload('a')).toMatchObject({ state: 'queued', error: 'offline' })
      await settle(seconds * SECOND - 1)
      expect(web.calls).toHaveLength(tries)
      await settle(1)
      expect(web.calls).toHaveLength(tries + 1)
    }
    await answer(accepted())
    expect(upload('a')).toMatchObject({ state: 'uploaded', error: null })
    expect(failed).toEqual([])
  })

  it('offline: a new clip, automatic or by hand, tries again at once', async () => {
    queue.start()
    queue.offer(clip('a'))
    await settle()
    await answer(refused('offline'))
    queue.offer(clip('b'))
    await settle()
    expect(sent()).toEqual(['a', 'a'])
    await answer(refused('offline'))
    clip('c')
    queue.enqueue('c')
    await settle()
    expect(sent()).toEqual(['a', 'a', 'c'])
  })

  it('rate limited: that server waits as long as Discord asked, even for clips queued by hand, and the others go on', async () => {
    queue.start()
    queue.offer(clip('a'))
    await settle()
    await answer(slowDown(7 * SECOND))
    expect(upload('a')).toMatchObject({ state: 'queued', error: 'rate_limited' })
    clip('b')
    queue.enqueue('b')
    clip('elsewhere')
    queue.enqueue('elsewhere', { serverId: STUDY.id })
    await settle()
    expect(sent()).toEqual(['a', 'elsewhere'])
    await answer(slowDown(20 * SECOND))
    await settle(7 * SECOND - 1)
    expect(sent()).toEqual(['a', 'elsewhere'])
    await settle(1)
    expect(sent()).toEqual(['a', 'elsewhere', 'b'])
    await answer(accepted())
    await answer(accepted())
    await settle(20 * SECOND)
    expect(sent()).toEqual(['a', 'elsewhere', 'b', 'a', 'elsewhere'])
  })

  it('rejected: retries twice, then fails and moves on', async () => {
    queue.start()
    queue.offer(clip('a'))
    queue.offer(clip('b'))
    await settle()
    await answer(refused('rejected'))
    await settle(2 * SECOND)
    await answer(refused('rejected'))
    expect(failed).toEqual([])
    await settle(10 * SECOND)
    await answer(refused('rejected'))
    expect(upload('a')).toMatchObject({ state: 'failed', error: 'rejected' })
    expect(failed).toEqual(['a'])
    expect(sent()).toEqual(['a', 'a', 'a', 'b'])
  })

  it('missing file: fails without contacting Discord and moves on', async () => {
    queue.start()
    missing.add('a')
    queue.offer(clip('a'))
    queue.offer(clip('b'))
    await settle()
    expect(upload('a')).toMatchObject({ state: 'failed', error: 'file_missing' })
    expect(failed).toEqual(['a'])
    expect(sent()).toEqual(['b'])
  })

  it('treats an unexpected error as a refusal and never logs the sign-in', async () => {
    web.bot.sendClip = () => Promise.reject(new TypeError(`bad header Bearer ${TOKEN}`))
    queue.start()
    queue.offer(clip('a'))
    await settle(MINUTE)
    expect(upload('a')).toMatchObject({ state: 'failed', error: 'rejected' })
    expect(logged.length).toBeGreaterThan(0)
    expect(JSON.stringify(logged)).not.toContain(TOKEN)
  })
})

it('a clip Discord accepted without a readable answer is posted once and has no link', async () => {
  queue.start()
  queue.offer(clip('a'))
  await settle()
  await answer({ ok: true, messageId: null, channelId: '20' })
  await settle(10 * MINUTE)
  expect(sent()).toEqual(['a'])
  expect(upload('a')).toMatchObject({ state: 'uploaded', messageUrl: null })
})

describe('connection', () => {
  it('not connected: offer leaves the clip alone and enqueue explains what to do', () => {
    dis.disconnect()
    queue.start()
    expect(queue.offer(clip('a')).upload.state).toBe('none')
    expect(() => queue.enqueue('a')).toThrow(expect.objectContaining({ code: 'not_connected', message: expect.stringMatching(/^Sign in with Discord/) }))
    expect(state('a')).toBe('none')
  })

  it('revoked: tells the service, holds the rest, and carries on with all of them after reconnecting', async () => {
    queue.start()
    for (const id of ['a', 'b', 'c']) queue.offer(clip(id))
    await settle()
    await answer(refused('revoked'))
    expect(dis.discord.markRevoked).toHaveBeenCalledTimes(1)
    expect(upload('a')).toMatchObject({ state: 'failed', error: 'revoked' })
    expect(failed).toEqual(['a'])
    await settle(10 * MINUTE)
    expect(sent()).toEqual(['a'])
    expect([state('b'), state('c')]).toEqual(['queued', 'queued'])

    expect(queue.offer(clip('d')).upload.state).toBe('none')
    expect(() => queue.enqueue('d')).toThrow(expect.objectContaining({ code: 'not_connected', message: expect.stringMatching(/Sign in again/) }))

    dis.connect('token-2')
    for (let i = 0; i < 3; i++) {
      await settle()
      expect(last().token).toBe('token-2')
      await answer(accepted())
    }
    expect(sent()).toEqual(['a', 'a', 'b', 'c'])
  })

  it('revoked: after reconnecting, automatic clips still wait if the switch is off, by-hand ones do not', async () => {
    queue.start()
    queue.offer(clip('auto'))
    await settle()
    await answer(refused('revoked'))
    dis.connect()
    await settle()
    settings.update({ autoUpload: false })
    clip('hand')
    queue.enqueue('hand')
    await answer(refused('revoked'))
    dis.connect()
    await settle()
    expect(sent()).toEqual(['auto', 'auto', 'hand'])
    await answer(refused('revoked'))
    expect(upload('hand')).toMatchObject({ state: 'failed', error: 'revoked' })
    dis.connect()
    await settle()
    expect(sent()).toEqual(['auto', 'auto', 'hand', 'hand'])
    expect(state('auto')).toBe('queued')
  })

  it('disconnecting stops the upload and clears the queue, so nothing is posted by the next person', async () => {
    queue.start()
    queue.offer(clip('a'))
    queue.offer(clip('b'))
    clip('hand')
    queue.enqueue('hand')
    await settle()
    dis.disconnect()
    await settle()
    expect(last().signal.aborted).toBe(true)
    expect([state('a'), state('b'), state('hand')]).toEqual(['none', 'none', 'none'])
    expect(failed).toEqual([])
    const before = sent().length
    dis.connect('somebody-else')
    await settle(10 * MINUTE)
    expect(sent()).toHaveLength(before)
  })

  it('disconnecting also clears clips that were waiting for a reconnect', async () => {
    queue.start()
    queue.offer(clip('a'))
    await settle()
    await answer(refused('revoked'))
    dis.disconnect()
    dis.connect('token-2')
    await settle(10 * MINUTE)
    expect(upload('a')).toMatchObject({ state: 'none', error: null })
    expect(sent()).toEqual(['a'])
  })

  it('never requeues a clip that was just posted, even if the news of it triggers a disconnect', async () => {
    queue.start()
    queue.onUploaded(() => dis.disconnect())
    queue.offer(clip('a'))
    await settle()
    await answer(accepted())
    expect(state('a')).toBe('uploaded')
  })

  it('does not blame a new sign-in when the old one ends during an upload', async () => {
    queue.start()
    queue.offer(clip('a'))
    await settle()
    dis.connect('token-2')
    await answer(refused('revoked'))
    expect(dis.discord.markRevoked).not.toHaveBeenCalled()
    expect(last().token).toBe('token-2')
    await answer(accepted())
    expect(state('a')).toBe('uploaded')
  })

  it('tries once more with a renewed sign-in, and only then believes that it is over', async () => {
    dis.renewTo('token-2')
    queue.start()
    queue.offer(clip('a'))
    await settle()
    await answer(refused('revoked'))
    expect(web.calls.map(({ token }) => token)).toEqual([TOKEN, 'token-2'])
    await answer(accepted())
    expect(state('a')).toBe('uploaded')

    queue.offer(clip('b'))
    await settle()
    dis.renewTo('token-3')
    await answer(refused('revoked'))
    expect(dis.discord.markRevoked).not.toHaveBeenCalled()
    await answer(refused('revoked'))
    expect(dis.discord.markRevoked).toHaveBeenCalledTimes(1)
    expect(upload('b')).toMatchObject({ state: 'failed', error: 'revoked' })
    expect(failed).toEqual(['b'])
    expect(sent()).toEqual(['a', 'a', 'b', 'b'])
  })

  it('waits like for any other lost connection while the sign-in cannot be renewed', async () => {
    dis.discord.access.mockResolvedValueOnce({ ok: false, reason: 'offline' })
    queue.start()
    queue.offer(clip('a'))
    await settle()
    expect(upload('a')).toMatchObject({ state: 'queued', error: 'offline' })
    expect(web.calls).toHaveLength(0)
    await settle(5 * SECOND)
    expect(sent()).toEqual(['a'])
  })

  it('sends nothing when the person signs out while the sign-in is being renewed', async () => {
    let renewed!: (access: { ok: true; token: string }) => void
    dis.discord.access.mockReturnValueOnce(new Promise((done) => (renewed = done)))
    queue.start()
    queue.offer(clip('a'))
    await settle()
    dis.disconnect()
    renewed({ ok: true, token: TOKEN })
    await settle(10 * MINUTE)
    expect(web.calls).toHaveLength(0)
    expect(upload('a')).toEqual(NONE)
  })

  it('leaves nothing waiting when nobody is signed in any more at the start', async () => {
    queue.offer(clip('a'))
    dis.disconnect()
    crashAndReopen()
    queue.start()
    dis.connect()
    await settle(10 * MINUTE)
    expect(upload('a')).toEqual(NONE)
    expect(web.calls).toHaveLength(0)
  })

  it('from a version without the bot: takes back what was waiting for the old channel and posts nothing', async () => {
    const link = 'https://discord.com/channels/1/2/3'
    clip('waiting', { upload: { ...NONE, state: 'queued' } })
    clip('interrupted', { upload: { ...NONE, state: 'uploading' } })
    clip('failed', { upload: { ...NONE, state: 'failed', error: 'revoked' } })
    clip('again', { upload: { ...NONE, state: 'queued', messageUrl: link, uploadedAt: 5 } })
    const done = clip('done', { upload: { ...NONE, state: 'uploaded', messageUrl: link, uploadedAt: 5 } })
    dis.change({ name: '', status: 'moved', servers: [], mainId: null })
    queue.start()
    for (const id of ['waiting', 'interrupted', 'failed']) expect(upload(id)).toEqual(NONE)
    expect(upload('again')).toEqual(done.upload)
    expect(upload('done')).toEqual(done.upload)
    expect(queue.offer(clip('new')).upload.state).toBe('none')
    expect(() => queue.enqueue('new')).toThrow(expect.objectContaining({ code: 'not_connected', message: expect.stringMatching(/^Sign in with Discord/) }))
    dis.connect()
    await settle(10 * MINUTE)
    expect(web.calls).toHaveLength(0)
  })
})

describe('servers', () => {
  it('posts by hand to the one that was asked for, and says where it is', async () => {
    queue.start()
    clip('a')
    expect(queue.enqueue('a', { serverId: STUDY.id }).upload).toMatchObject({ state: 'queued', server: STUDY })
    await settle()
    expect(last().serverId).toBe(STUDY.id)
    await answer(accepted())
    expect(upload('a')).toMatchObject({ state: 'uploaded', server: STUDY, messageUrl: 'https://discord.com/channels/11/20/30' })
  })

  it('remembers the server across a restart, and the newest choice counts', async () => {
    clip('a')
    queue.enqueue('a', { serverId: STUDY.id })
    clip('b')
    queue.enqueue('b', { serverId: STUDY.id })
    queue.enqueue('b', { serverId: FRIENDS.id })
    crashAndReopen()
    dis.change({ mainId: null })
    queue.start()
    await settle()
    await answer(accepted())
    await answer(accepted())
    expect(web.calls.map(({ file, serverId }) => [file.name, serverId])).toEqual([['a.mp4', STUDY.id], ['b.mp4', FRIENDS.id]])
  })

  it('by itself only uses the main one, and only while that works', async () => {
    queue.start()
    for (const patch of [
      { mainId: null }, { mainId: null, servers: [server(STUDY)] }, { mainId: FRIENDS.id, servers: [server(FRIENDS, 'no_channel'), server(STUDY)] },
      { servers: [server(FRIENDS, 'not_allowed')] }, { servers: [server(FRIENDS)], status: 'revoked' as const },
    ]) {
      dis.change(patch)
      expect(queue.offer(clip(`c${made}`)).upload).toEqual(NONE)
    }
    dis.connect()
    dis.change({ mainId: STUDY.id })
    expect(queue.offer(clip('a')).upload.server).toEqual(STUDY)
  })

  it('by hand without a choice: the main one, or else the only one that works', () => {
    clip('a')
    for (const [servers, mainId, expected] of [
      [[server(FRIENDS), server(STUDY)], STUDY.id, STUDY],
      [[server(FRIENDS), server(STUDY, 'no_channel')], STUDY.id, FRIENDS],
      [[server(FRIENDS, 'not_allowed'), server(STUDY)], null, STUDY],
    ] as const) {
      dis.change({ servers: [...servers], mainId })
      expect(queue.enqueue('a').upload.server).toEqual(expected)
    }
  })

  it.each<[string, Partial<DiscordConnection>, string | undefined, RegExp]>([
    ['the sign-in ran out', { status: 'revoked' }, undefined, /Sign in again/],
    ['no server has the bot', { servers: [], mainId: null }, undefined, /None of your servers has the Clipline bot yet/],
    ['none is chosen', { mainId: null }, undefined, /^Choose a server/],
    ['the only one has no channel', { mainId: null, servers: [server(STUDY, 'no_channel')] }, undefined, /^Study group has no clips channel .*\/clipline channel/],
    ['the main one does not let them', { servers: [server(FRIENDS, 'not_allowed')] }, undefined, /^Friends does not let you post/],
    ['the one they asked for has no channel', { servers: [server(FRIENDS), server(STUDY, 'no_channel')] }, STUDY.id, /^Study group has no clips channel/],
    ['the one they asked for is not there', {}, '99', /^Choose a server/],
  ])('explains what to do when %s', (_name, patch, serverId, message) => {
    dis.change(patch)
    const before = clip('a')
    expect(() => queue.enqueue('a', { serverId })).toThrow(expect.objectContaining({ code: 'not_connected', message: expect.stringMatching(message) }))
    expect(lib.clips.get('a')).toEqual(before)
  })

  it.each(['no_channel', 'not_allowed'] as const)('one that refuses (%s) is marked, its clips fail with one notice, and the others go on', async (reason) => {
    queue.start()
    clip('elsewhere')
    for (const id of ['a', 'b']) queue.offer(clip(id))
    await settle()
    queue.enqueue('elsewhere', { serverId: STUDY.id })
    await answer(refused(reason))
    expect(dis.discord.markServer).toHaveBeenCalledExactlyOnceWith(FRIENDS.id, reason)
    for (const id of ['a', 'b']) expect(upload(id)).toMatchObject({ state: 'failed', error: reason, server: FRIENDS })
    expect(failed).toEqual(['a'])
    expect(last().serverId).toBe(STUDY.id)
    await answer(accepted())
    expect(state('elsewhere')).toBe('uploaded')
    expect(sent()).toEqual(['a', 'elsewhere'])
  })

  it('that disappears takes its waiting clips with it, quietly, and they go on when it is back', async () => {
    settings.update({ autoUpload: false })
    queue.start()
    for (const id of ['a', 'b', 'c']) {
      clip(id)
      queue.enqueue(id, id === 'c' ? {} : { serverId: STUDY.id, message: id.toUpperCase() })
    }
    dis.change({ servers: [server(FRIENDS)] })
    await settle()
    // Nobody asks "a" and "b" to be sent any more.
    expect(sent()).toEqual(['c'])
    for (const id of ['a', 'b']) expect(upload(id)).toMatchObject({ state: 'failed', error: 'no_channel', server: STUDY })
    await answer(accepted())
    crashAndReopen()
    queue.start()
    dis.change({ servers: [server(FRIENDS), server(STUDY)] })
    await settle()
    await answer(accepted())
    await answer(accepted())
    expect(web.calls.map(({ file }) => file.message)).toEqual(['A', 'B'])
    expect(failed).toEqual([])
  })

  it('that blocked the person does not get their old clips once it lets them in again', async () => {
    queue.start()
    queue.offer(clip('a'))
    await settle()
    await answer(refused('not_allowed'))
    dis.change({ servers: [server(FRIENDS), server(STUDY)] })
    await settle(10 * MINUTE)
    expect(upload('a')).toMatchObject({ state: 'failed', error: 'not_allowed' })
    expect(queue.offer(clip('b')).upload.state).toBe('queued')
  })

  it('leaves the upload that is under way to its own end when the list changes', async () => {
    queue.start()
    queue.offer(clip('a'))
    await settle()
    dis.change({ servers: [server(FRIENDS, 'no_channel'), server(STUDY)] })
    expect(last().signal.aborted).toBe(false)
    await answer(accepted())
    expect(state('a')).toBe('uploaded')
  })

  it('that looks fine but keeps refusing is not asked for ever', async () => {
    queue.start()
    queue.offer(clip('a'))
    await settle()
    for (let i = 0; i < 5; i++) {
      if (last().file.name === 'a.mp4' && state('a') === 'uploading') await answer(refused('no_channel'))
      dis.change({ servers: [server(FRIENDS), server(STUDY)] })
      await settle()
    }
    expect(sent()).toEqual(['a', 'a'])
    expect(failed).toEqual(['a', 'a'])
    expect(upload('a')).toMatchObject({ state: 'failed', error: 'no_channel' })
    // By hand it gets a fresh start.
    queue.enqueue('a')
    await settle()
    await answer(refused('no_channel'))
    dis.change({ servers: [server(FRIENDS), server(STUDY)] })
    await settle()
    expect(sent()).toHaveLength(4)
  })

  it('cannot be changed while the clip is on its way', async () => {
    queue.start()
    clip('a')
    queue.enqueue('a')
    await settle()
    expect(() => queue.enqueue('a', { serverId: STUDY.id })).toThrow(expect.objectContaining({ code: 'busy', message: expect.stringContaining('Friends') }))
    expect(queue.enqueue('a', { serverId: FRIENDS.id }).upload.state).toBe('uploading')
    await answer(accepted())
    await settle(MINUTE)
    expect(sent()).toEqual(['a'])
  })

  it('still says where the first post is when a second one, elsewhere, is taken back', async () => {
    queue.start()
    clip('a')
    queue.enqueue('a')
    await settle()
    await answer(accepted())
    queue.enqueue('a', { serverId: STUDY.id })
    expect(upload('a').server).toEqual(STUDY)
    expect(queue.cancel('a').upload).toMatchObject({ state: 'uploaded', server: FRIENDS })
    queue.enqueue('a', { serverId: STUDY.id })
    dis.disconnect()
    expect(upload('a')).toMatchObject({ state: 'uploaded', server: null, messageUrl: 'https://discord.com/channels/10/20/30' })
  })

  it('is known for a clip that is too big, so that a smaller copy can go there', () => {
    clip('a', { sizeBytes: 30 * MIB })
    expect(queue.enqueue('a', { serverId: STUDY.id }).upload).toMatchObject({ state: 'too_big', server: STUDY })
  })
})

describe('by hand', () => {
  it('never posts twice when the clip is already waiting or on its way', async () => {
    queue.start()
    clip('a')
    queue.enqueue('a')
    queue.enqueue('a')
    await settle()
    expect(queue.enqueue('a').upload.state).toBe('uploading')
    await answer(accepted())
    await settle(MINUTE)
    expect(sent()).toEqual(['a'])
  })

  it('posts an uploaded clip again when asked, and cancelling that keeps the first link', async () => {
    queue.start()
    clip('a')
    queue.enqueue('a')
    await settle()
    await answer(accepted('first'))
    queue.enqueue('a')
    await settle()
    expect(queue.cancel('a').upload).toMatchObject({ state: 'uploaded', messageUrl: expect.stringMatching(/first$/) })
    await settle()
    queue.enqueue('a')
    await settle()
    await answer(accepted('second'))
    expect(upload('a').messageUrl).toMatch(/second$/)
    expect(sent()).toEqual(['a', 'a', 'a'])
  })

  it('gives a failed clip a fresh set of retries', async () => {
    queue.start()
    clip('a')
    for (let round = 0; round < 2; round++) {
      queue.enqueue('a')
      for (let i = 0; i < 3; i++) {
        await settle(10 * SECOND)
        await answer(refused('rejected'))
      }
    }
    expect(sent()).toHaveLength(6)
    expect(failed).toEqual(['a', 'a'])
  })

  it('explains when the clip no longer exists', () => {
    expect(() => queue.enqueue('gone')).toThrow(expect.objectContaining({ code: 'not_found' }))
  })
})

describe('cancel', () => {
  it('takes a waiting clip out of the queue', async () => {
    queue.start()
    queue.offer(clip('a'))
    queue.offer(clip('b'))
    await settle()
    expect(queue.cancel('b').upload.state).toBe('none')
    await answer(accepted())
    await settle(MINUTE)
    expect(sent()).toEqual(['a'])
  })

  it('stops the upload in progress and moves on', async () => {
    queue.start()
    queue.offer(clip('a'))
    queue.offer(clip('b'))
    await settle()
    expect(queue.cancel('a').upload).toEqual(NONE)
    expect(web.calls[0]!.signal.aborted).toBe(true)
    await settle(MINUTE)
    expect(state('a')).toBe('none')
    expect(sent()).toEqual(['a', 'b'])
    expect(failed).toEqual([])
  })

  it('keeps the link when Discord had already accepted the file, and does not post it again', async () => {
    web.ignoreAborts()
    queue.start()
    clip('a')
    queue.enqueue('a')
    await settle()
    expect(queue.cancel('a').upload.state).toBe('none')
    queue.enqueue('a')
    await settle()
    expect(web.calls).toHaveLength(1)
    await answer(accepted())
    expect(upload('a')).toMatchObject({ state: 'uploaded', messageUrl: 'https://discord.com/channels/10/20/30', server: FRIENDS })
    expect(uploaded).toEqual(['a'])
    await settle(MINUTE)
    expect(sent()).toEqual(['a'])
  })

  it('works before the file has started to leave', async () => {
    queue.start()
    queue.offer(clip('a'))
    await Promise.resolve()
    expect(state('a')).toBe('uploading')
    queue.cancel('a')
    await settle(MINUTE)
    expect(state('a')).toBe('none')
    expect(web.calls).toHaveLength(0)
  })

  it('leaves finished clips as they are', async () => {
    queue.start()
    queue.offer(clip('a'))
    await settle()
    await answer(accepted())
    expect(queue.cancel('a').upload.state).toBe('uploaded')
  })

  it('stops quietly when the clip is deleted from the library during its upload', async () => {
    queue.start()
    queue.offer(clip('a'))
    queue.offer(clip('b'))
    await settle()
    lib.remove('a')
    await settle()
    expect(web.calls[0]!.signal.aborted).toBe(true)
    expect(sent()).toEqual(['a', 'b'])
    expect(failed).toEqual([])
  })
})

describe('what is posted', () => {
  async function messageFor(title: string): Promise<string> {
    const id = `t${web.calls.length}`
    clip(id, { title })
    queue.enqueue(id)
    await settle()
    const { message } = last().file
    await answer(accepted())
    return message
  }
  /** What a reader sees: escapes removed */
  const shown = (message: string): string => message.replace(/\\(.)/g, '$1').replaceAll('\u200b', '')

  beforeEach(() => queue.start())

  it('is the plain title', async () => {
    expect(await messageFor('Clip 21 Dec, 14:31')).toBe('Clip 21 Dec, 14:31')
  })

  it('turns off formatting and masked links but still reads the same', async () => {
    const title = '**bold** _it_ ~~no~~ ||spoiler|| `code` [here](https://x.y) a\\b'
    const message = await messageFor(title)
    expect(message).toBe('\\*\\*bold\\*\\* \\_it\\_ \\~\\~no\\~\\~ \\|\\|spoiler\\|\\| \\`code\\` \\[here\\](https://x.y) a\\\\b')
    expect(shown(message)).toBe(title)
  })

  it('turns off headings, quotes and lists at the start', async () => {
    expect(await messageFor('# Big')).toBe('\\# Big')
    expect(await messageFor('-# small')).toBe('\\-# small')
    expect(await messageFor('> quote')).toBe('\\> quote')
    expect(await messageFor('1. first')).toBe('1\\. first')
    expect(await messageFor('a\n# not a heading')).toBe('a # not a heading')
  })

  it('pings nobody', async () => {
    const message = await messageFor('@everyone @here <@123> <@&456> <#789>')
    expect(message).not.toMatch(/@(everyone|here|&?\d)/)
    expect(message).not.toMatch(/(^|[^\\])<[@#]/)
  })

  it('is at most 200 characters and never ends in half an escape or half an emoji', async () => {
    expect(await messageFor('x'.repeat(500))).toBe('x'.repeat(200))
    expect(await messageFor('x' + '*'.repeat(300))).toBe('x' + '\\*'.repeat(99))
    expect(await messageFor('x' + '\u{1F600}'.repeat(300))).toBe('x' + '\u{1F600}'.repeat(99))
  })

  it('uses the message from the settings, or the one written for this clip', async () => {
    settings.update({ uploadMessage: '**{title}** in {app}, {length} on {date}' })
    const details = { title: 'Big_win', app: 'Hades', durationMs: 3_661_000, createdAt: new Date(2026, 11, 21, 14, 31).getTime() }
    clip('a', details)
    queue.enqueue('a')
    clip('b', details)
    queue.enqueue('b', { message: 'Look, @everyone: {title}\nin {app}' })
    clip('c', details)
    queue.enqueue('c', { message: '' })
    for (let i = 0; i < 3; i++) {
      await settle()
      await answer(accepted())
    }
    const messages = Object.fromEntries(web.calls.map(({ file }) => [file.name, file.message]))
    expect(messages).toEqual({
      'a.mp4': '**Big\\_win** in Hades, 1:01:01 on 21 Dec 2026',
      'b.mp4': 'Look, @\u200beveryone: Big\\_win\nin Hades',
      'c.mp4': '',
    })
  })

  it('keeps the message for a clip while it waits, even across a restart, and the newest one counts', async () => {
    settings.update({ autoUpload: false })
    clip('a')
    queue.enqueue('a', { message: 'first' })
    queue.enqueue('a', { message: 'second' })
    clip('b')
    queue.enqueue('b')
    await settle()
    crashAndReopen()
    queue.start()
    await settle()
    await answer(refused('offline'))
    await settle(5 * SECOND)
    await answer(accepted())
    await answer(accepted())
    expect(web.calls.map(({ file }) => file.message)).toEqual(['second', 'second', 'b'])
    queue.enqueue('a')
    await settle()
    expect(last().file.message).toBe('a')
  })

  it.each([
    ['{title} - {app}', 'T'],
    ['{title} ({app})', 'T'],
    ['{title} [ {app} ]', 'T'],
    ['{title} **{app}**', 'T'],
    ['{app}: {title}', 'T'],
    ['{app}! {title}', 'T'],
    ['{app} {title}', 'T'],
    ['{title}, {app}, {date}', 'T, 1 Jan 2026'],
    ['{title} | {app} | {length}', 'T | 0:30'],
    ['{title} {app} {length}', 'T 0:30'],
    ['{title}, {app} {length}', 'T, 0:30'],
    ['{title}, {app}{length}', 'T, 0:30'],
    ['{title} ({app}, {length})', 'T (0:30)'],
    ['{title} ({length}, {app})', 'T (0:30)'],
    ['{title} ({app}) - {length}', 'T - 0:30'],
    ['{title}. {app}.', 'T.'],
    ['New clip: {app}', 'New clip'],
    ['New clip {app}!', 'New clip!'],
    ['GG! {app}', 'GG!'],
    ['# {app}: {title}', '# T'],
    ['\u{1F3AE} {app}: {title}', '\u{1F3AE} T'],
    ['{app} :fire: {title}', ':fire: T'],
    ['{title} :fire: {app}', 'T :fire:'],
    ['{title}\n# {app}\n\n{length}', 'T\n\n0:30'],
    ['{app}', ''],
    ['{title} {unknown}', 'T {unknown}'],
  ])('leaves nothing behind where the app is not known: %s', async (template, expected) => {
    clip('a', { title: 'T', createdAt: new Date(2026, 0, 1).getTime() })
    queue.enqueue('a', { message: template })
    await settle()
    expect(last().file.message).toBe(expected)
  })

  it('leaves out the length of a screenshot, and never changes what a title ends with', async () => {
    clip('a', { title: 'C++', kind: 'screenshot', durationMs: 0 })
    queue.enqueue('a', { message: '{title} - {app} ({length})' })
    await settle()
    expect(last().file.message).toBe('C++')
    await answer(accepted())
    clip('b', { title: 'Say {app}', app: 'Notes & co.' })
    queue.enqueue('b', { message: '{title} | {app}' })
    await settle()
    expect(last().file.message).toBe('Say {app} | Notes & co.')
  })

  it('fits in one Discord message, however much is written', async () => {
    clip('a', { title: '*'.repeat(500) })
    queue.enqueue('a', { message: 'x' + '{title} \u{1F600}'.repeat(100) })
    await settle()
    const { message } = last().file
    expect(message.length).toBeLessThanOrEqual(2000)
    expect(message.length).toBeGreaterThan(1990)
    expect(message).toMatch(/(\\\*| |\u{1F600})$/u)
  })

  it('has no link when the channel is not known', async () => {
    clip('a')
    queue.enqueue('a')
    await settle()
    await answer({ ok: true, messageId: '30', channelId: null })
    expect(upload('a')).toMatchObject({ state: 'uploaded', messageUrl: null, server: FRIENDS })
  })
})

describe('progress', () => {
  it('updates the library at most 5 times a second, and never after a cancel', async () => {
    queue.start()
    queue.offer(clip('a'))
    await settle()
    lib.updates.length = 0
    for (let i = 1; i <= 200; i++) {
      await settle(10)
      last().progress(i / 200)
    }
    expect(lib.updates.length).toBeGreaterThanOrEqual(9)
    expect(lib.updates.length).toBeLessThanOrEqual(10)
    expect(upload('a').progress).toBeGreaterThan(0.9)
    const { progress } = last()
    queue.cancel('a')
    await settle(SECOND)
    progress(1)
    expect(upload('a')).toEqual(NONE)
  })
})

describe('stopping and restarting', () => {
  it('stop puts the current clip back in the queue at once', async () => {
    queue.start()
    queue.offer(clip('a'))
    await settle()
    await queue.stop()
    expect(web.calls[0]!.signal.aborted).toBe(true)
    expect(upload('a')).toEqual({ ...NONE, state: 'queued', server: FRIENDS })
    await settle(10 * MINUTE)
    expect(sent()).toEqual(['a'])
    queue.start()
    await settle()
    expect(sent()).toEqual(['a', 'a'])
  })

  it('stop keeps the link when Discord accepts the file at the last moment', async () => {
    web.ignoreAborts()
    queue.start()
    queue.offer(clip('a'))
    await settle()
    const stopped = queue.stop()
    last().reply(accepted())
    await stopped
    expect(state('a')).toBe('uploaded')
  })

  it('stop does not wait for an upload that will not end, nor leave timers behind', async () => {
    web.ignoreAborts()
    queue.start()
    queue.offer(clip('a'))
    await settle()
    let stopped = false
    void queue.stop().then(() => (stopped = true))
    await settle(SECOND)
    expect(stopped).toBe(true)
    await answer(refused('offline'))
    expect(state('a')).toBe('queued')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stop during an offline wait resolves and cancels the wait', async () => {
    queue.start()
    queue.offer(clip('a'))
    await settle()
    await answer(refused('offline'))
    await queue.stop()
    expect(vi.getTimerCount()).toBe(0)
    expect(upload('a')).toMatchObject({ state: 'queued', error: 'offline' })
  })

  it('stop while servers have to wait leaves no timers behind, and forgets those waits', async () => {
    queue.start()
    queue.offer(clip('a'))
    await settle()
    await answer(slowDown(MINUTE))
    clip('b')
    queue.enqueue('b', { serverId: STUDY.id })
    await settle()
    await answer(slowDown(MINUTE))
    await queue.stop()
    expect(vi.getTimerCount()).toBe(0)
    queue.start()
    await settle()
    expect(sent()).toEqual(['a', 'b', 'b'])
  })

  it('a clip that was uploading when the app crashed is uploaded again', async () => {
    queue.start()
    queue.offer(clip('a'))
    await settle()
    expect(state('a')).toBe('uploading')
    crashAndReopen()
    queue.start()
    await settle()
    expect(sent()).toEqual(['a'])
    await answer(accepted())
    expect(state('a')).toBe('uploaded')
  })

  it('remembers after a restart which clips were queued by hand', async () => {
    queue.start()
    queue.offer(clip('auto1'))
    queue.offer(clip('auto2'))
    clip('hand')
    queue.enqueue('hand')
    await settle()
    settings.update({ autoUpload: false })
    crashAndReopen()
    queue.start()
    await settle()
    await answer(accepted())
    await settle(10 * MINUTE)
    expect(sent()).toEqual(['hand'])
    expect([state('auto1'), state('auto2')]).toEqual(['queued', 'queued'])

    crashAndReopen()
    queue.start()
    await settle(MINUTE)
    expect(web.calls).toHaveLength(0)
    settings.update({ autoUpload: true })
    await settle()
    expect(sent()).toEqual(['auto1'])
  })

  it('leaves clips in every finished state alone', async () => {
    const before = [
      clip('none'),
      clip('uploaded', { upload: { ...NONE, state: 'uploaded', uploadedAt: 5, messageUrl: 'x' } }),
      clip('too_big', { upload: { ...NONE, state: 'too_big' } }),
      clip('rejected', { upload: { ...NONE, state: 'failed', error: 'rejected' } }),
      clip('file_missing', { upload: { ...NONE, state: 'failed', error: 'file_missing' } }),
      clip('not_allowed', { upload: { ...NONE, state: 'failed', error: 'not_allowed', server: STUDY } }),
    ]
    queue.start()
    await settle(10 * MINUTE)
    expect(before.map(({ id }) => lib.clips.get(id))).toEqual(before)
    expect(web.calls).toHaveLength(0)
  })

  it('a clip that failed as revoked, by hand, still uploads after a restart and a reconnect', async () => {
    settings.update({ autoUpload: false })
    queue.start()
    clip('hand')
    queue.enqueue('hand')
    await settle()
    await answer(refused('revoked'))
    crashAndReopen()
    queue.start()
    await settle(MINUTE)
    expect(state('hand')).toBe('failed')
    dis.connect()
    await settle()
    expect(sent()).toEqual(['hand'])
  })

  it('posts nothing by surprise when the by-hand list is damaged', async () => {
    settings.update({ autoUpload: false })
    clip('hand')
    queue.enqueue('hand')
    writeFileSync(join(folder, 'by-hand.json'), '{"oops')
    crashAndReopen()
    queue.start()
    await settle(MINUTE)
    expect(web.calls).toHaveLength(0)
    expect(state('hand')).toBe('queued')
    queue.enqueue('hand')
    await settle()
    expect(sent()).toEqual(['hand'])
  })

  it('forgets by-hand clips once they are done', async () => {
    queue.start()
    clip('a')
    queue.enqueue('a')
    await settle()
    expect(JSON.parse(readFileSync(join(folder, 'by-hand.json'), 'utf8'))).toEqual(['a'])
    await answer(accepted())
    expect(JSON.parse(readFileSync(join(folder, 'by-hand.json'), 'utf8'))).toEqual([])
  })
})

describe('real files', () => {
  it('are read for their size and never changed, whatever happens to the upload', async () => {
    vi.useRealTimers()
    const names = ['ok', 'cancelled', 'refused', 'huge']
    for (const name of names) writeFileSync(join(folder, `${name}.mp4`), name)
    const look = () => names.map((name) => [readFileSync(join(folder, `${name}.mp4`), 'utf8'), statSync(join(folder, `${name}.mp4`)).mtimeMs])
    const before = look()
    queue = createUploadQueue({
      library: lib.library, bot: web.bot, discord: dis.discord, settings, log: () => undefined,
      file: join(folder, 'by-hand.json'),
    })
    queue.start()
    const send = async (id: string, extra: Partial<Clip> = {}): Promise<void> => {
      const { length } = web.calls
      clip(id, extra)
      queue.enqueue(id)
      await vi.waitFor(() => expect(web.calls).toHaveLength(length + 1))
    }

    await send('ok')
    last().reply(accepted())
    await vi.waitFor(() => expect(state('ok')).toBe('uploaded'))
    await send('cancelled')
    queue.cancel('cancelled')
    await send('refused')
    last().reply(refused('too_big'))
    await vi.waitFor(() => expect(state('refused')).toBe('too_big'))
    clip('huge', { sizeBytes: 100 * MIB })
    queue.enqueue('huge')
    clip('gone')
    queue.enqueue('gone')
    await vi.waitFor(() => expect(upload('gone')).toMatchObject({ state: 'failed', error: 'file_missing' }))
    await queue.stop()
    expect(look()).toEqual(before)
  })
})
