// Posts clips to Discord, one at a time. Each clip's upload state and the server it goes to live in the library, so the
// queue survives a restart. Clip files are only ever read here, never changed.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { APP_NAME, DISCORD_LIMIT_BYTES } from '@shared/constants'
import { canPost, mainServer, openServers } from '@shared/discord'
import { AppError } from '@shared/errors'
import type { Clip, ClipUpload, DiscordConnection, DiscordServer, UploadErrorCode, UploadsState } from '@shared/types'
import type { BotClient, DiscordService, Library, Log, SendResult, SettingsStore, Unsubscribe, UploadQueue } from '../contracts'
import { Emitter } from '../emitter'

export interface UploadQueueOptions {
  library: Library
  bot: BotClient
  discord: DiscordService
  settings: SettingsStore
  log: Log
  /** Small JSON file listing the waiting clips that were queued by hand, and what was written with them */
  file: string
  /** Size on disk, or null when the file is gone. Replaced in tests */
  fileSize?: (path: string) => Promise<number | null>
}

/**
 * The file travels with the message text, file name and part headers, about 7 KB at worst. Discord documents
 * its limit per file, so this only matters if something on the way counts the whole request.
 */
const BODY_ALLOWANCE = 8 * 1024
const PROGRESS_EVERY_MS = 200
const OFFLINE_FIRST_WAIT_MS = 5_000
const OFFLINE_MAX_WAIT_MS = 5 * 60_000
/** One wait per retry after Discord refuses a clip. */
const REFUSED_WAITS_MS = [2_000, 10_000]
const STOP_WAIT_MS = 1_000
/** How often one clip may be turned away because of the server's channel before it stops going back in the queue by itself. */
const MAX_TURNED_AWAY = 2
/** Discord's own limit */
const MAX_MESSAGE_LENGTH = 2000
const MAX_VALUE_LENGTH = 200

type Server = NonNullable<ClipUpload['server']>

interface Job {
  clip: Clip
  server: Server
  abort: AbortController
  done: Promise<void>
}

type Outcome = SendResult | { ok: false; reason: 'over_limit' | 'file_missing'; detail: string }

/** Clips that failed like this go back in the queue once the sign-in or their server works again. */
const comesBack = (error: UploadErrorCode | null): boolean => error === 'revoked' || error === 'no_channel'

export function createUploadQueue(options: UploadQueueOptions): UploadQueue {
  const { library, bot, discord, settings, log } = options
  const fileSize = options.fileSize ?? sizeOnDisk
  const byHand = createByHandList(options.file, log)
  const refusals = new Map<string, number>()
  /** The bot service cannot see every problem with a channel, so a server can look fine and still refuse, again and again. */
  const turnedAway = new Map<string, number>()
  const tooBig = new Emitter<[clip: Clip, limitBytes: number]>()
  const uploaded = new Emitter<[clip: Clip]>()
  const failed = new Emitter<[clip: Clip]>()
  const stateChanged = new Emitter<[state: UploadsState]>()

  let running = false
  let paused = false
  let current: Job | null = null
  /** While set, nothing is sent. */
  let hold: { reason: 'offline' | 'refused'; timer: NodeJS.Timeout } | null = null
  /** Servers where Discord asked us to wait. The others go on. */
  const resting = new Map<string, NodeJS.Timeout>()
  let offlineTries = 0
  let subscriptions: Unsubscribe[] = []

  const configuredLimit = (): number => DISCORD_LIMIT_BYTES[settings.get().discordLimit]
  const fits = (bytes: number): boolean => bytes <= configuredLimit() - BODY_ALLOWANCE

  /* ---------- Recording what happened to a clip ---------- */

  /** Null when the clip was deleted from the library meanwhile. */
  function mark(id: string, patch: Partial<ClipUpload>): Clip | null {
    return library.get(id) ? library.setUpload(id, patch) : null
  }

  function forget(id: string): void {
    byHand.delete(id)
    refusals.delete(id)
    turnedAway.delete(id)
  }

  /** The link of an earlier post is kept while a clip waits to be posted again. */
  function requeue(id: string, error: UploadErrorCode | null = null): void {
    mark(id, { state: 'queued', progress: 0, error })
  }

  function markTooBig(id: string, limitBytes: number): void {
    forget(id)
    const clip = mark(id, { state: 'too_big', progress: 0, error: null })
    if (clip) tooBig.emit(clip, limitBytes)
  }

  function markFailed(id: string, error: UploadErrorCode): Clip | null {
    // For a clip that goes back in the queue, it still matters who queued it.
    if (!comesBack(error)) forget(id)
    return mark(id, { state: 'failed', progress: 0, error })
  }

  function giveUp(id: string, error: UploadErrorCode): void {
    const clip = markFailed(id, error)
    if (clip) failed.emit(clip)
  }

  /* ---------- Waiting ---------- */

  function clearHold(): void {
    clearTimeout(hold?.timer)
    hold = null
  }

  function holdFor(reason: NonNullable<typeof hold>['reason'], ms: number): void {
    clearHold()
    if (!running) return
    const timer = setTimeout(() => {
      hold = null
      pump()
    }, ms)
    hold = { reason, timer }
  }

  function rest(serverId: string, ms: number): void {
    if (!running) return
    const timer = setTimeout(() => {
      resting.delete(serverId)
      pump()
    }, ms)
    resting.set(serverId, timer)
  }

  /** Something changed: try now instead of sitting out an offline wait. Discord's own waits are respected. */
  function wake(): void {
    if (hold?.reason === 'offline') clearHold()
    // Deferred so that offer() and enqueue() return the clip as 'queued'.
    queueMicrotask(pump)
  }

  /* ---------- Sending ---------- */

  function nextClip(): Clip | undefined {
    const automatic = settings.get().autoUpload && !paused
    return library
      .list({})
      .filter(({ id, upload }) => upload.state === 'queued' && (automatic || byHand.has(id)) && upload.server && !resting.has(upload.server.id))
      .sort((a, b) => Number(byHand.has(b.id)) - Number(byHand.has(a.id)) || a.createdAt - b.createdAt)[0]
  }

  function pump(): void {
    if (!running || current || hold || discord.connection()?.status !== 'ok') return
    const clip = nextClip()
    const server = clip?.upload.server
    if (!server) return
    const job: Job = { clip, server, abort: new AbortController(), done: Promise.resolve() }
    current = job
    job.done = run(job)
  }

  async function run(job: Job): Promise<void> {
    let outcome: Outcome
    try {
      mark(job.clip.id, { state: 'uploading', progress: 0, error: null })
      outcome = await send(job)
    } catch (error) {
      // Only the kind of error: its message could contain something secret.
      outcome = { ok: false, reason: 'rejected', detail: error instanceof Error ? error.name : 'unknown error' }
    }
    // From here the result is final; stop() or a disconnect must no longer put this clip back in the queue.
    current = null
    try {
      conclude(job, outcome)
    } catch (error) {
      log('uploads', 'could not record the result of an upload', error)
      holdFor('refused', OFFLINE_FIRST_WAIT_MS)
    }
    pump()
  }

  async function send(job: Job): Promise<Outcome> {
    const { clip, server, abort } = job
    const bytes = await fileSize(clip.filePath)
    abort.signal.throwIfAborted()
    if (bytes === null) return { ok: false, reason: 'file_missing', detail: 'no file on disk' }
    if (!fits(bytes)) return { ok: false, reason: 'over_limit', detail: `${bytes} bytes` }

    let updatedAt = performance.now()
    const onProgress = (fraction: number): void => {
      const now = performance.now()
      if (current !== job || abort.signal.aborted || now - updatedAt < PROGRESS_EVERY_MS) return
      updatedAt = now
      mark(clip.id, { progress: fraction })
    }
    const message = writeMessage(byHand.message(clip.id) ?? settings.get().uploadMessage, clip)
    const file = { path: clip.filePath, name: basename(clip.filePath), message }
    const post = async (refused?: string): Promise<SendResult> => {
      const access = await discord.access(refused)
      abort.signal.throwIfAborted()
      if (!access.ok) return { ok: false, reason: access.reason, detail: 'no sign-in' }
      const result = await bot.sendClip(access.token, server.id, file, { signal: abort.signal, onProgress })
      // Discord can end a sign-in early, or the person signed in again meanwhile. Another one may still work.
      return !result.ok && result.reason === 'revoked' && !refused ? post(access.token) : result
    }
    return post()
  }

  function conclude({ clip, server, abort }: Job, outcome: Outcome): void {
    const { id } = clip
    if (outcome.ok) {
      offlineTries = 0
      forget(id)
      const { channelId, messageId } = outcome
      const messageUrl = channelId && messageId && `https://discord.com/channels/${server.id}/${channelId}/${messageId}`
      const done = mark(id, { state: 'uploaded', progress: 1, error: null, messageUrl, uploadedAt: Date.now(), server })
      if (done) uploaded.emit(done)
      return
    }
    // Whoever aborted the upload has already recorded the clip's new state.
    if (abort.signal.aborted) return

    log('uploads', `clip not posted: ${outcome.reason}`, outcome.detail)
    if (outcome.reason !== 'offline') offlineTries = 0
    switch (outcome.reason) {
      case 'file_missing':
        return giveUp(id, 'file_missing')
      case 'over_limit':
        return markTooBig(id, configuredLimit())
      case 'too_big':
        // The server may not be boosted as the settings say, so name the limit that really applies.
        return markTooBig(id, clip.sizeBytes > DISCORD_LIMIT_BYTES.standard ? DISCORD_LIMIT_BYTES.standard : configuredLimit())
      case 'offline':
        requeue(id, 'offline')
        return holdFor('offline', Math.min(OFFLINE_FIRST_WAIT_MS * 2 ** offlineTries++, OFFLINE_MAX_WAIT_MS))
      case 'rate_limited':
        requeue(id, 'rate_limited')
        return rest(server.id, outcome.retryAfterMs)
      case 'revoked':
        discord.markRevoked()
        return giveUp(id, 'revoked')
      case 'no_channel':
      case 'not_allowed':
        turnedAway.set(id, (turnedAway.get(id) ?? 0) + 1)
        discord.markServer(server.id, outcome.reason)
        return giveUp(id, outcome.reason)
      case 'rejected': {
        const refused = refusals.get(id) ?? 0
        const wait = REFUSED_WAITS_MS[refused]
        if (wait === undefined) return giveUp(id, 'rejected')
        refusals.set(id, refused + 1)
        requeue(id)
        return holdFor('refused', wait)
      }
    }
  }

  /** Stops the upload in progress and puts its clip back in the queue. */
  function suspend(): void {
    if (!current || current.abort.signal.aborted) return
    current.abort.abort()
    requeue(current.clip.id)
  }

  /** Takes a clip out of the queue, stopping its upload if that has begun. */
  function withdraw({ id, upload }: Clip): Clip {
    if (current?.clip.id === id) current.abort.abort()
    forget(id)
    // Withdrawing a second post does not undo the first one.
    const before = upload.uploadedAt === null ? ({ state: 'none', server: null } as const) : ({ state: 'uploaded', server: postedIn(upload) } as const)
    return library.setUpload(id, { ...before, progress: 0, error: null })
  }

  /** The clip may have been on its way to another server than the one it was posted in, which only the link still knows. */
  function postedIn({ messageUrl, server }: ClipUpload): Server | null {
    const id = messageUrl?.split('/')[4]
    const known = server?.id === id ? server : discord.connection()?.servers.find((entry) => entry.id === id)
    return known ? { id: known.id, name: known.name } : null
  }

  /** Brings the clips that wait in line with who is signed in and which servers work. */
  function follow(connection: DiscordConnection | null): void {
    if (connection?.status === 'revoked') return
    for (const clip of library.list({})) {
      const { state, error, server } = clip.upload
      if (state !== 'queued' && state !== 'uploading' && !comesBack(error)) continue
      // After signing out nothing may be left waiting: the next servers can belong to other people.
      // Without a server, it was waiting for a channel that a version before 0.4.0 used.
      if (connection?.status !== 'ok' || !server) withdraw(clip)
      else if (state !== 'uploading') {
        const known = connection.servers.find(({ id }) => id === server.id)
        const problem = known ? known.problem : 'no_channel'
        if (problem && error !== problem) markFailed(clip.id, problem)
        else if (!problem && state === 'failed' && (turnedAway.get(clip.id) ?? 0) < MAX_TURNED_AWAY) requeue(clip.id)
      }
    }
  }

  function add(clip: Clip, { id, name }: DiscordServer): Clip {
    const queued = library.setUpload(clip.id, { state: 'queued', progress: 0, error: null, server: { id, name } })
    if (!fits(clip.sizeBytes)) {
      markTooBig(clip.id, configuredLimit())
      return library.get(clip.id) ?? clip
    }
    wake()
    return queued
  }

  /** Where a clip goes that is uploaded by hand. If nowhere, the message says what to do about it. */
  function destination(serverId?: string): DiscordServer {
    const connection = discord.connection()
    const open = openServers(connection)
    const wanted = serverId ? connection?.servers.find(({ id }) => id === serverId) : mainServer(connection)
    if (wanted && open.includes(wanted)) return wanted
    if (!serverId && open.length === 1) return open[0]!
    throw new AppError('not_connected', whyNowhere(connection, wanted ?? (open.length ? null : connection?.servers[0])))
  }

  function find(id: string): Clip {
    const clip = library.get(id)
    if (!clip) throw new AppError('not_found', 'That clip is no longer in your library.')
    return clip
  }

  return {
    offer(clip) {
      const connection = discord.connection()
      const wanted = clip.kind === 'clip' && clip.upload.state === 'none' && settings.get().autoUpload && !paused && canPost(connection)
      return wanted ? add(clip, mainServer(connection)!) : clip
    },

    enqueue(clipId, { message, serverId } = {}) {
      const clip = find(clipId)
      const server = destination(serverId)
      const { state, server: now } = clip.upload
      if (state === 'uploading' && serverId && serverId !== now?.id) {
        throw new AppError('busy', `This clip is being uploaded to ${now?.name ?? 'another server'} right now. Wait until that is done, then try again.`)
      }
      turnedAway.delete(clipId)
      byHand.add(clipId, message)
      return state === 'uploading' ? clip : add(clip, server)
    },

    state: () => ({ paused }),

    pause(next) {
      if (next !== paused) {
        paused = next
        stateChanged.emit({ paused })
        if (!paused) wake()
      }
      return { paused }
    },

    cancel(clipId) {
      const clip = find(clipId)
      return clip.upload.state === 'queued' || clip.upload.state === 'uploading' ? withdraw(clip) : clip
    },

    start() {
      if (running) return
      running = true
      for (const { id, upload } of library.list({})) if (upload.state === 'uploading') requeue(id)
      follow(discord.connection())
      byHand.keepOnly(
        library
          .list({})
          .filter(({ upload }) => upload.state === 'queued' || comesBack(upload.error))
          .map((clip) => clip.id),
      )
      subscriptions = [
        settings.onChange((next, previous) => {
          if (next.autoUpload && !previous.autoUpload) wake()
        }),
        discord.onChange((connection) => {
          follow(connection)
          if (connection?.status === 'ok') wake()
        }),
        library.onRemoved((id) => {
          if (current?.clip.id === id) current.abort.abort()
          forget(id)
        }),
      ]
      pump()
    },

    async stop() {
      if (!running) return
      running = false
      for (const unsubscribe of subscriptions) unsubscribe()
      clearHold()
      for (const timer of resting.values()) clearTimeout(timer)
      resting.clear()
      const job = current
      if (!job) return
      suspend()
      // Normally instant. If Discord accepted the file at the last moment, this is when its link gets saved.
      let timer: NodeJS.Timeout | undefined
      await Promise.race([job.done, new Promise((resolve) => (timer = setTimeout(resolve, STOP_WAIT_MS)))])
      clearTimeout(timer)
    },

    onTooBig: tooBig.on,
    onUploaded: uploaded.on,
    onFailed: failed.on,
    onState: stateChanged.on,
  }
}

/** `server`: the one that was asked for, or that is to blame. */
function whyNowhere(connection: DiscordConnection | null, server: DiscordServer | null | undefined): string {
  if (!connection || connection.status === 'moved') return 'Sign in with Discord in Settings before uploading.'
  if (connection.status === 'revoked') return 'Your Discord sign-in no longer works. Sign in again in Settings, then try again.'
  if (!connection.servers.length) return `None of your servers has the ${APP_NAME} bot yet. Add it to a server in Settings, then try again.`
  if (server?.problem === 'no_channel') return `${server.name} has no clips channel that works. Someone who manages it has to choose one with /clipline channel.`
  if (server?.problem === 'not_allowed') return `${server.name} does not let you post clips right now.`
  return 'Choose a server for your clips in Settings first.'
}

async function sizeOnDisk(path: string): Promise<number | null> {
  try {
    const info = await stat(path)
    return info.isFile() ? info.size : null
  } catch {
    return null
  }
}

/**
 * Remembers across restarts which waiting clips were queued by hand, and the message written for them, if any. Any other
 * waiting clip counts as automatic, so if this file is lost, nothing is posted while auto-upload is off.
 */
function createByHandList(file: string, log: Log) {
  let messages = new Map(read())

  /** Entries are an id, or an id with its message. */
  function read(): [id: string, message: string | undefined][] {
    try {
      const saved: unknown = JSON.parse(readFileSync(file, 'utf8'))
      if (!Array.isArray(saved)) return []
      return saved.flatMap((entry: unknown): [string, string | undefined][] => {
        const [id, message]: unknown[] = Array.isArray(entry) ? entry : [entry]
        return typeof id === 'string' ? [[id, typeof message === 'string' ? message : undefined]] : []
      })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log('uploads', 'could not read the list of clips queued by hand', error)
      return []
    }
  }

  function save(): void {
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify([...messages].map(([id, message]) => (message === undefined ? id : [id, message]))))
    } catch (error) {
      log('uploads', 'could not save the list of clips queued by hand', error)
    }
  }

  return {
    has: (id: string): boolean => messages.has(id),
    message: (id: string): string | undefined => messages.get(id),
    /** The newest message counts. */
    add(id: string, message?: string): void {
      if (messages.has(id) && messages.get(id) === message) return
      messages.set(id, message)
      save()
    },
    delete(id: string): void {
      if (messages.delete(id)) save()
    },
    keepOnly(wanted: string[]): void {
      const before = messages.size
      messages = new Map([...messages].filter(([id]) => wanted.includes(id)))
      if (messages.size !== before) save()
    },
  }
}

/* ---------- What is posted with a clip ---------- */

const TOKEN = /\{(title|app|date|length)\}/
const OPENING = /(?:[([“]\s*|["']|\*+|_+|~~|\|\||`)$/
const CLOSING: Record<string, string> = { '(': ')', '[': ']', '“': '”' }
/** What people put between two things, such as " - ". A colon can also belong to an emoji like ":fire:" */
const LINK_BEFORE = /(?:[\s–—|/;,.·•&+-]|(?<!:\w+):)+$/
const LINK_AFTER = /^(?:[\s–—|/;,.!?·•&+-]|:(?!\w+:))+/
const SOMETHING = /[\p{L}\p{N}\p{Extended_Pictographic}]/u

/**
 * The person's own words may use Discord's formatting. What comes from elsewhere, such as the name of a game, is shown
 * exactly as it is. Nothing in either can ping anyone.
 */
function writeMessage(template: string, { title, app, createdAt, durationMs }: Clip): string {
  const values: Record<string, string> = {
    title: plain(title),
    app: plain(app ?? ''),
    date: new Date(createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
    length: durationMs > 0 ? clock(durationMs) : '',
  }
  const text = template
    .split('\n')
    .flatMap((line) => withoutGaps(line, (name) => !!values[name]))
    .join('\n')
    .trim()
    .replace(new RegExp(TOKEN, 'g'), (_, name: string) => values[name]!)
    .replaceAll('@', '@\u200b')
  return cut(text, MAX_MESSAGE_LENGTH)
}

/** Takes out the tokens that have no value. Nothing is left of a line that said nothing else. */
function withoutGaps(line: string, isKnown: (name: string) => boolean): string[] {
  // Texts and the names of tokens by turns
  const [start = '', ...rest] = line.split(TOKEN)
  let text = start
  let gaps = 0
  for (let i = 0; i < rest.length; i += 2) {
    const [name = '', after = ''] = rest.slice(i, i + 2)
    if (isKnown(name)) text += `{${name}}${after}`
    else {
      text = closeGap(text, after, i + 2 === rest.length)
      gaps++
    }
  }
  return gaps && !SOMETHING.test(text) ? [] : [text.replace(/\s+/g, ' ').trim()]
}

/** Joins what stood around a missing value, without the brackets and punctuation that only made sense with it. */
function closeGap(before: string, after: string, isLast: boolean): string {
  const open = OPENING.exec(before)?.[0]
  const close = open && (CLOSING[open.trim()] ?? open)
  if (open && close && after.trimStart().startsWith(close)) {
    return closeGap(before.slice(0, -open.length), after.trimStart().slice(close.length), isLast)
  }
  if (open || !/[\p{L}\p{N}]/u.test(before)) return before + after.replace(LINK_AFTER, '')
  const linkFollows = LINK_AFTER.exec(after)?.[0].trim() || /^[)\]”]/.test(after) || (isLast && !after.trim())
  return linkFollows ? before.replace(LINK_BEFORE, '') + after : before + after
}

/** "0:30", "1:02:03" */
function clock(ms: number): string {
  const total = Math.max(1, Math.round(ms / 1000))
  const [hours, minutes, seconds] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
  const pad = (value: number): string => String(value).padStart(2, '0')
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`
}

/** Text as Discord should show it: no formatting and no links behind words. */
function plain(text: string): string {
  const safe = text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\*_~`|[\]<]/g, '\\$&')
    // Headings, quotes and lists only count at the start of a line.
    .replace(/^(?=[#>-])/, '\\')
    .replace(/^(\d+)(?=\.)/, '$1\\')
  return cut(safe, MAX_VALUE_LENGTH)
}

/** Cuts between whole characters, never inside an escape or an emoji. */
function cut(text: string, length: number): string {
  let kept = ''
  for (const [piece] of text.matchAll(/\\.|[^\\]|\\/gsu)) {
    if (kept.length + piece.length > length) break
    kept += piece
  }
  return kept
}
