// Who is signed in to Discord, and the servers where they can post clips.
import { APP_NAME, OAUTH_PORTS } from '@shared/constants'
import { mainServer } from '@shared/discord'
import { AppError } from '@shared/errors'
import type { DiscordConnection, DiscordServer } from '@shared/types'
import type { BotClient, DiscordService, Log, SecretStore, ServersResult } from '../contracts'
import { Emitter } from '../emitter'
import { byName } from './botClient'
import { send, SMALL_IDLE_MS } from './http'
import { cancelled, renew, revoke, signIn, type Tokens } from './oauth'

const DISCORD_API = 'https://discord.com/api/v10'
const SECRET_KEY = 'discord'
const AUTHORIZE_URL = 'https://discord.com/oauth2/authorize'
const SIGN_IN_TIMEOUT_MS = 5 * 60_000
const RENEW_BEFORE_MS = 5 * 60_000

export interface DiscordServiceOptions {
  clientId: string
  secrets: SecretStore
  bot: BotClient
  openExternal: (url: string) => Promise<void>
  log: Log
  apiBase?: string
  authorizeUrl?: string
  ports?: readonly number[]
  timeoutMs?: number
}

/** What is kept, encrypted, between runs. */
interface Saved extends Tokens, Omit<DiscordConnection, 'status'> {
  status: 'ok' | 'revoked'
  /** Their Discord ID, because names are not unique. Empty while it is not known */
  personId: string
}
/** What versions before 0.4.0 kept: the secret address of one channel, which had no bot. */
interface Moved {
  hook: { id: string; token: string }
  connectedAt: number
}
type Access = Awaited<ReturnType<DiscordService['access']>>

export function createDiscordService(options: DiscordServiceOptions): DiscordService {
  const { secrets, bot, log, apiBase = DISCORD_API } = options
  const app = { clientId: options.clientId, apiBase, log }
  const changed = new Emitter<[DiscordConnection | null]>()
  let { saved, moved } = load(secrets, log)
  /** Goes up whenever somebody signs in or out, so that answers which arrive too late are noticed. */
  let turn = 0
  let attempt: { stop: AbortController; done: Promise<unknown> } | null = null
  let renewing: Promise<Access> | null = null
  let refreshing: Promise<DiscordConnection | null> | null = null

  const connection = (): DiscordConnection | null => {
    if (moved) return { name: '', status: 'moved', connectedAt: moved.connectedAt, servers: [], mainId: null }
    if (!saved) return null
    const { name, status, connectedAt, servers, mainId } = saved
    return { name, status, connectedAt, servers, mainId }
  }

  /** Tells everyone only if something changed that they can see. Without a working disk it still counts until the app closes. */
  const update = (patch: Partial<Saved>): void => {
    if (!saved) return
    const [before, visible] = [JSON.stringify(saved), JSON.stringify(connection())]
    saved = { ...saved, ...patch }
    if (JSON.stringify(saved) === before) return
    try {
      secrets.set(SECRET_KEY, JSON.stringify(saved))
    } catch {
      log('discord', 'The connection could not be stored')
    }
    if (JSON.stringify(connection()) !== visible) changed.emit(connection())
  }

  const removeOldAddress = ({ hook }: Moved): Promise<unknown> =>
    send('DELETE', `${apiBase}/webhooks/${encodeURIComponent(hook.id)}/${encodeURIComponent(hook.token)}`, { idleMs: SMALL_IDLE_MS }).catch(() => undefined)

  /* ---------- Staying signed in ---------- */

  const access = async (refused?: string): Promise<Access> => {
    if (saved?.status !== 'ok') return { ok: false, reason: 'revoked' }
    const { accessToken, expiresAt } = saved
    if (accessToken !== refused && expiresAt - Date.now() > RENEW_BEFORE_MS) return { ok: true, token: accessToken }
    // Discord replaces both tokens each time, so a second renewal beside this one would end the sign-in.
    return (renewing ??= renewNow(saved).finally(() => (renewing = null)))
  }

  const renewNow = async ({ refreshToken }: Saved): Promise<Access> => {
    const mine = turn
    const result = await renew(app, refreshToken)
    if (turn !== mine) {
      // Signed out meanwhile, so nobody will use what Discord just handed out.
      if (!saved && typeof result === 'object') void revoke(app, result.refreshToken)
      return saved?.status === 'ok' ? { ok: true, token: saved.accessToken } : { ok: false, reason: 'revoked' }
    }
    if (result === 'offline') return { ok: false, reason: 'offline' }
    update(result === 'refused' ? { status: 'revoked' } : result)
    return result === 'refused' ? { ok: false, reason: 'revoked' } : { ok: true, token: result.accessToken }
  }

  /* ---------- Signing in ---------- */

  /** Asks for the servers first, so that everything is known when the interface hears of it. */
  const keepNew = async (tokens: Tokens, signal: AbortSignal): Promise<void> => {
    try {
      signal.throwIfAborted()
      const stopped = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
      const found = await Promise.race([bot.servers(tokens.accessToken), stopped])
      if (!found.ok) log('discord', 'Signed in, but the servers are not known yet', { reason: found.reason, detail: found.detail })
      const { personId, name, servers } = found.ok ? found : { personId: '', name: '', servers: [] }
      const again = personId && personId === saved?.personId ? saved : null
      const mainId = servers.some(({ id }) => id === again?.mainId) ? again!.mainId : onlyOpen(servers)
      const next: Saved = { ...tokens, personId, name, servers, mainId, status: 'ok', connectedAt: again?.connectedAt ?? Date.now() }
      store(next)
      if (saved && !again) {
        // Counts as signing out first, so clips still waiting are not posted by somebody else.
        saved = null
        changed.emit(null)
      }
      if (moved) void removeOldAddress(moved)
      moved = null
      saved = next
      turn++
      changed.emit(connection())
    } catch (error) {
      // With somebody signed in, this could end their sign-in too: Discord may keep only one per person.
      if (!saved) void revoke(app, tokens.refreshToken)
      throw error
    }
  }

  const store = (next: Saved): void => {
    try {
      secrets.set(SECRET_KEY, JSON.stringify(next))
    } catch (error) {
      log('discord', 'The new connection could not be stored')
      const message = `${APP_NAME} could not save the sign-in on this computer. Restart ${APP_NAME}, then try again.`
      throw new AppError('failed', error instanceof AppError ? error.message : message)
    }
  }

  const connect = async (signal: AbortSignal, earlier: Promise<unknown> | undefined): Promise<DiscordConnection> => {
    await earlier // so that its port is free again
    await signIn(
      {
        ...app, signal,
        authorizeUrl: options.authorizeUrl ?? AUTHORIZE_URL,
        ports: options.ports ?? OAUTH_PORTS,
        timeoutMs: options.timeoutMs ?? SIGN_IN_TIMEOUT_MS,
        openExternal: options.openExternal,
      },
      (tokens) => keepNew(tokens, signal),
    )
    log('discord', 'Signed in')
    // Someone may have signed out again while the browser was still showing the last page.
    return connection() ?? fail()
  }

  /* ---------- Servers ---------- */

  const askForServers = async (refused?: string): Promise<ServersResult | Extract<Access, { ok: false }>> => {
    const allowed = await access(refused)
    if (!allowed.ok) return allowed
    const found = await bot.servers(allowed.token)
    // Discord can end a sign-in early. Renewing it once shows whether it is really over.
    return !found.ok && found.reason === 'revoked' && !refused ? askForServers(allowed.token) : found
  }

  const refreshNow = async (): Promise<DiscordConnection | null> => {
    const mine = turn
    if (saved?.status !== 'ok') return connection()
    const found = await askForServers()
    // Signed out, or in again, meanwhile: the answer belongs to somebody else.
    if (turn !== mine) return connection()
    if (found.ok) update(merge(saved, found))
    else if (found.reason === 'revoked') update({ status: 'revoked' })
    else throw refreshProblem(found.reason)
    return connection()
  }

  return {
    connection,
    access,

    async connect() {
      if (!options.clientId) {
        throw new AppError('not_configured', `This copy of ${APP_NAME} is not set up for Discord yet. Ask whoever gave it to you for a newer version.`)
      }
      const earlier = attempt
      const stop = new AbortController()
      const mine = { stop, done: Promise.resolve() as Promise<unknown> }
      attempt = mine
      earlier?.stop.abort()
      const run = connect(stop.signal, earlier?.done)
      mine.done = run.catch(() => undefined)
      try {
        return await run
      } finally {
        if (attempt === mine) attempt = null
      }
    },

    cancelConnect: () => attempt?.stop.abort(),

    async disconnect() {
      attempt?.stop.abort()
      if (!saved && !moved) return
      const [signedIn, old] = [saved, moved]
      secrets.delete(SECRET_KEY)
      saved = moved = null
      turn++
      changed.emit(null)
      log('discord', 'Signed out')
      if (signedIn) await revoke(app, signedIn.refreshToken)
      if (old) await removeOldAddress(old)
    },

    refresh: () => (refreshing ??= refreshNow().finally(() => (refreshing = null))),

    setMain(serverId) {
      if (!saved?.servers.some(({ id }) => id === serverId)) {
        throw new AppError('not_found', 'That server is no longer in your list. Choose another one.')
      }
      update({ mainId: serverId })
      return connection()!
    },

    markRevoked: () => update({ status: 'revoked' }),
    markServer: (serverId, problem) => update({ servers: saved?.servers.map((server) => (server.id === serverId ? { ...server, problem } : server)) }),
    onChange: changed.on,
  }
}

const onlyOpen = (servers: DiscordServer[]): string | null => {
  const open = servers.filter(({ problem }) => !problem)
  return open.length === 1 ? open[0]!.id : null
}

/** The main server is never dropped silently: the person has to see why nothing is posted there any more. */
function merge(before: Saved, { personId, name, servers }: Extract<ServersResult, { ok: true }>): Partial<Saved> {
  const main = mainServer(before)
  const isGone = main && !servers.some(({ id }) => id === main.id)
  const all = isGone ? [...servers, { ...main, problem: main.problem ?? ('no_channel' as const) }].sort(byName) : servers
  return { personId, name, servers: all, mainId: before.mainId ?? onlyOpen(all) }
}

const fail = (): never => {
  throw cancelled()
}

function refreshProblem(reason: 'offline' | 'rate_limited' | 'rejected'): AppError {
  switch (reason) {
    case 'offline':
      return new AppError('offline', 'Your servers could not be checked. Check your internet connection and try again.')
    case 'rate_limited':
      return new AppError('rate_limited', 'Discord asked us to slow down. Wait a minute, then try again.')
    default:
      return new AppError('failed', 'Your servers could not be checked. Try again in a few minutes.')
  }
}

/* ---------- Reading what was stored ---------- */

function load(secrets: SecretStore, log: Log): { saved: Saved | null; moved: Moved | null } {
  try {
    const text = secrets.get(SECRET_KEY)
    if (text === null) return { saved: null, moved: null }
    const stored: unknown = JSON.parse(text)
    if (isSaved(stored)) return { saved: stored, moved: null }
    if (isMoved(stored)) return { saved: null, moved: stored }
  } catch {
    // The error itself may quote the stored text, so it is not logged.
  }
  log('discord', 'The stored connection could not be read, so nobody counts as signed in')
  return { saved: null, moved: null }
}

const isText = (value: unknown): boolean => typeof value === 'string' && value !== ''
const isId = (value: unknown): boolean => typeof value === 'string' && /^\d+$/.test(value)

function isSaved(value: unknown): value is Saved {
  const saved = value as Partial<Saved> | null
  return (
    isText(saved?.accessToken) && isText(saved?.refreshToken) && typeof saved?.expiresAt === 'number' && typeof saved.name === 'string' && typeof saved.personId === 'string' &&
    Array.isArray(saved.servers) && saved.servers.every((server) => isId(server?.id) && typeof server.name === 'string') &&
    (saved.mainId === null || isId(saved.mainId)) && (saved.status === 'ok' || saved.status === 'revoked') && typeof saved.connectedAt === 'number'
  )
}

function isMoved(value: unknown): value is Moved {
  const moved = value as Partial<Moved> | null
  return isId(moved?.hook?.id) && isText(moved?.hook?.token) && typeof moved?.connectedAt === 'number'
}
