import { Agent, get, request as httpRequest } from 'node:http'
import { connect as openSocket, createServer, type AddressInfo, type Server } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppError } from '@shared/errors'
import type { DiscordConnection, DiscordServer } from '@shared/types'
import type { BotClient, DiscordService, SecretStore, ServersResult } from '../../src/main/contracts'
import { createBotClient } from '../../src/main/discord/botClient'
import { problemPage } from '../../src/main/discord/oauth'
import { createDiscordService, type DiscordServiceOptions } from '../../src/main/discord/service'
import { startBotService, type BotService } from '../helpers/botService'
import { GUILD, startFakeDiscord, type FakeDiscord } from '../helpers/fakeDiscord'

const DAY = 24 * 60 * 60_000
const [OTHER, OTHER_CHANNEL] = ['300000000000000001', '300000000000000002']
let discord: FakeDiscord
/** The real bot service */
let bot: BotService
let stored: Map<string, string>
let secrets: SecretStore
let logged: string[]
let errors: string[]
/** What the browser tab ended up showing */
let tabs: { status: number; html: string }[]
let opened: string[]

beforeEach(async () => {
  discord = await startFakeDiscord()
  bot = await startBotService(discord)
  await bot.store.setChannel(GUILD, discord.channelId, 'clips')
  stored = new Map()
  secrets = { get: (key) => stored.get(key) ?? null, set: (key, value) => void stored.set(key, value), delete: (key) => void stored.delete(key) }
  logged = []
  errors = []
  tabs = []
  opened = []
})

afterEach(async () => {
  vi.useRealTimers()
  // Whatever a test did: nothing secret or private may reach the log or an error message.
  const visible = [...logged, ...errors].join('\n')
  for (const secret of [...discord.secrets, 'Robin', 'Friday Night Squad']) expect(visible).not.toContain(secret)
  expect(visible).not.toMatch(/webhooks\/|code_verifier|state=/)
  await bot.close()
  await discord.close()
})

const browse = async (url: string): Promise<void> => {
  opened.push(url)
  // A tab may finish loading only after its test has ended.
  const shown = tabs
  const response = await fetch(url)
  shown.push({ status: response.status, html: await response.text() })
}
/** The first page the browser finished loading */
const tab = () => vi.waitFor(() => tabs[0] ?? Promise.reject(new Error('No page was shown')))
/** A browser that opens the page but never gets an answer from the person */
const ignore = async (url: string): Promise<void> => void opened.push(url)

function service(extra: Partial<DiscordServiceOptions> = {}): DiscordService {
  return createDiscordService({
    clientId: discord.bot.appId,
    secrets,
    bot: createBotClient({ address: bot.url }),
    openExternal: browse,
    log: (area, message, detail) => void logged.push(`${area} ${message} ${JSON.stringify(detail) ?? ''}`),
    apiBase: discord.apiBase,
    authorizeUrl: discord.authorizeUrl,
    ports: [0],
    ...extra,
  })
}

async function failure(promise: Promise<unknown>): Promise<AppError> {
  const error = await promise.then(() => null, (reason: unknown) => reason)
  expect(error).toBeInstanceOf(AppError)
  errors.push(`${(error as AppError).message} ${(error as AppError).stack}`)
  return error as AppError
}

/** What this app itself asked of Discord, without the questions of the bot service */
const kinds = (): string[] => discord.received.map((entry) => entry.kind).filter((kind) => kind !== 'bot')
const news = (app: DiscordService): (DiscordConnection | null)[] => {
  const seen: (DiscordConnection | null)[] = []
  app.onChange((connection) => seen.push(connection))
  return seen
}
const kept = () => JSON.parse(stored.get('discord')!)
const squad = (more: Partial<DiscordServer> = {}): DiscordServer => ({
  id: GUILD, name: 'Friday Night Squad', channel: 'clips', channelUrl: `https://discord.com/channels/${GUILD}/${discord.channelId}`, problem: null, ...more,
})
const studyGroup = (more: Partial<DiscordServer> = {}): DiscordServer => ({
  id: OTHER, name: 'Study group', channel: 'talk', channelUrl: `https://discord.com/channels/${OTHER}/${OTHER_CHANNEL}`, problem: null, ...more,
})
/** The person is in a second server that has the bot */
async function joinOther(): Promise<void> {
  discord.bot.servers.set(OTHER, 'Study group')
  discord.bot.members.set(`${OTHER}/${discord.person.id}`, {})
  await bot.store.setChannel(OTHER, OTHER_CHANNEL, 'talk')
}
/** A bot service that gives these answers, one after another, and after that the real ones */
function botThat(...answers: (Partial<ServersResult> | Promise<ServersResult>)[]): BotClient & { asked: string[] } {
  const real = createBotClient({ address: bot.url })
  const asked: string[] = []
  return {
    ...real, asked,
    servers: async (token) => {
      asked.push(token)
      const answer = answers.shift()
      return answer ? ({ ok: false, detail: 'x', ...(await answer) } as ServersResult) : real.servers(token)
    },
  }
}
const redirectOf = (url: string): URL => new URL(new URL(url).searchParams.get('redirect_uri')!)
const portIsFree = (port: number): Promise<boolean> =>
  new Promise((done) => {
    const socket = openSocket({ port, host: '127.0.0.1' }, () => (socket.destroy(), done(false)))
    socket.on('error', () => done(true))
  })

describe('signing in', () => {
  it('learns the name and the servers, stores them and tells everyone once', async () => {
    const app = service()
    const seen = news(app)
    const connection = await app.connect()

    expect(connection).toEqual({ name: 'Robin', status: 'ok', connectedAt: expect.any(Number), servers: [squad()], mainId: GUILD })
    expect(seen).toEqual([connection])
    // The sign-in stays, because every clip is posted with it.
    expect(kinds()).toEqual(['token'])
    expect(discord.received.every((entry) => entry.status === 200)).toBe(true)
    expect(discord.received[0]!.form).not.toHaveProperty('client_secret')

    const asked = new URL(opened[0]!).searchParams
    expect(asked.get('scope')).toBe('identify guilds')
    expect(asked.get('code_challenge_method')).toBe('S256')
    expect(asked.get('state')!.length).toBeGreaterThanOrEqual(43)
    expect(redirectOf(opened[0]!).pathname).toBe('/discord/callback')

    expect(await tab()).toEqual({ status: 200, html: expect.stringContaining('You are signed in') })
    expect(tabs[0]!.html).toContain('Clipline can now post clips to servers that have its bot.')
    expect(tabs[0]!.html).not.toMatch(/<script|src=|href=/)

    // The interface never sees the sign-in itself.
    for (const secret of discord.secrets) expect(JSON.stringify([app.connection(), seen])).not.toContain(secret)
    expect(await app.access()).toEqual({ ok: true, token: kept().accessToken })
  })

  it('uses a new state and proof every time', async () => {
    const app = service()
    await app.connect()
    await app.connect()
    const [first, second] = opened.map((url) => new URL(url).searchParams)
    expect(first!.get('state')).not.toBe(second!.get('state'))
    expect(first!.get('code_challenge')).not.toBe(second!.get('code_challenge'))
  })

  it('is remembered by the next run', async () => {
    const before = service()
    const connection = await before.connect()
    const after = service()
    expect(after.connection()).toEqual(connection)
    expect(await after.access()).toEqual(await before.access())
  })

  it('counts even when the servers cannot be asked, and catches up later', async () => {
    const app = service({ bot: botThat({ reason: 'offline', detail: 'HTTP 503' }) })
    expect(await app.connect()).toMatchObject({ status: 'ok', name: '', servers: [], mainId: null })
    expect(await tab()).toMatchObject({ status: 200 })
    expect(logged.join('\n')).toContain('HTTP 503')
    expect(await app.refresh()).toMatchObject({ name: 'Robin', servers: [squad()], mainId: GUILD })
  })

  it('leaves the choice to the person when several servers have the bot', async () => {
    await joinOther()
    const app = service()
    expect(await app.connect()).toMatchObject({ mainId: null, servers: [squad(), studyGroup()] })
    expect(app.setMain(OTHER).mainId).toBe(OTHER)
    expect(service().connection()!.mainId).toBe(OTHER)
    expect(() => app.setMain('5')).toThrow(expect.objectContaining({ code: 'not_found' }))
    await bot.store.block(GUILD, discord.person.id)
    // Only one of them is open now, but it was chosen before that.
    await app.connect()
    expect(app.connection()!.mainId).toBe(OTHER)
  })

  it('picks the only server that takes clips, not one where the person is blocked', async () => {
    await joinOther()
    await bot.store.block(OTHER, discord.person.id)
    expect(await service().connect()).toMatchObject({ mainId: GUILD, servers: [squad(), studyGroup({ problem: 'not_allowed' })] })
  })

  it.each([true, false])('again as the same person goes on as if nothing had happened, also under a new name (sign-in ran out: %s)', async (ranOut) => {
    await joinOther()
    const app = service()
    await app.connect()
    const { connectedAt } = app.setMain(OTHER)
    if (ranOut) app.markRevoked()
    discord.person.name = 'Robin 2'
    const seen = news(app)
    await app.connect()
    expect(seen).toEqual([expect.objectContaining({ status: 'ok', name: 'Robin 2', mainId: OTHER, connectedAt })])

    app.markRevoked()
    await bot.store.removeChannel(OTHER)
    // The main server is gone, and there is only one left.
    expect((await app.connect()).mainId).toBe(GUILD)
  })

  it.each<[string, (app: DiscordService) => void]>([
    ['as somebody else', (app) => {
      app.markRevoked()
      discord.person = { id: '200000000000000002', name: 'Sam', member: {} }
    }],
    ['as somebody else with the same name', () => (discord.person = { id: '200000000000000002', name: 'Robin', member: {} })],
    ['without learning who it is', (app) => app.markRevoked()],
  ])('again %s counts as signing out first', async (how, change) => {
    const app = service({ bot: how.startsWith('without') ? botThat({ ok: true, personId: discord.person.id, name: 'Robin', servers: [squad()] }, { reason: 'offline' }) : botThat() })
    await app.connect()
    change(app)
    const seen: unknown[] = []
    app.onChange((connection) => seen.push(connection, app.connection()))
    const connection = await app.connect()
    expect(seen).toEqual([null, null, connection, connection])
  })

  it('does not hand the main server on to somebody else', async () => {
    await joinOther()
    const app = service()
    await app.connect()
    app.setMain(OTHER)
    discord.person = { id: '200000000000000002', name: 'Sam', member: {} }
    discord.bot.members.set(`${OTHER}/200000000000000002`, {})
    expect(await app.connect()).toMatchObject({ name: 'Sam', mainId: null })
  })

  it('keeps the earlier connection when a new attempt fails', async () => {
    const app = service()
    const connection = await app.connect()
    const seen = news(app)
    discord.failNext('denied')
    expect((await failure(app.connect())).code).toBe('denied')
    expect(app.connection()).toEqual(connection)
    expect(seen).toEqual([])
    expect(await app.refresh()).toEqual(connection)
  })
})

describe('when signing in does not work out', () => {
  it('needs a client id', async () => {
    const error = await failure(service({ clientId: '' }).connect())
    expect(error.code).toBe('not_configured')
    expect(opened).toEqual([])
  })

  it('explains a declined request, in the app and in the tab', async () => {
    discord.failNext('denied')
    const error = await failure(service().connect())
    expect(error.code).toBe('denied')
    expect(await tab()).toMatchObject({ status: 400, html: expect.stringContaining(error.message) })
    expect(kinds()).toEqual([])
  })

  it.each([
    ['server_error', 'offline'],
    ['drop', 'offline'],
    ['rate_limited', 'failed'],
    ['rejected', 'failed'],
  ] as const)('a token exchange that ends in %s gives "%s"', async (problem, code) => {
    discord.failNext(problem, 'token')
    const app = service()
    expect((await failure(app.connect())).code).toBe(code)
    expect(app.connection()).toBeNull()
    expect((await tab()).html).toContain('You are not signed in')
  })

  it('logs why Discord refused, without repeating the code', async () => {
    const app = service({
      openExternal: async (url) => {
        const callback = redirectOf(url)
        callback.search = new URLSearchParams({ code: 'made-up-code', state: new URL(url).searchParams.get('state')! }).toString()
        await browse(callback.toString())
      },
    })
    expect((await failure(app.connect())).code).toBe('failed')
    expect(logged.join()).toMatch(/invalid_client/)
    expect(logged.join()).not.toContain('made-up-code')
  })

  it('times out', async () => {
    const app = service({ openExternal: ignore, timeoutMs: 40 })
    expect((await failure(app.connect())).code).toBe('timeout')
    expect(await portIsFree(Number(redirectOf(opened[0]!).port))).toBe(true)
  })

  it('can be cancelled while waiting and while Discord is answering', async () => {
    const app = service({ openExternal: ignore })
    const waiting = failure(app.connect())
    await vi.waitFor(() => expect(opened).toHaveLength(1))
    app.cancelConnect()
    expect((await waiting).code).toBe('cancelled')

    discord.failNext('hang', 'token')
    const busy = service()
    const answering = failure(busy.connect())
    await vi.waitFor(() => expect(kinds()).toEqual(['token']))
    busy.cancelConnect()
    expect((await answering).code).toBe('cancelled')
    expect((await tab()).html).toContain('cancelled')
    busy.cancelConnect() // nothing left to cancel
  })

  it('can be cancelled while the servers are being asked, and then ends the new sign-in', async () => {
    const slow = botThat(new Promise(() => undefined))
    const app = service({ bot: slow })
    const connecting = failure(app.connect())
    await vi.waitFor(() => expect(slow.asked).toHaveLength(1))
    app.cancelConnect()
    expect((await connecting).code).toBe('cancelled')
    expect([app.connection(), stored.size]).toEqual([null, 0])
    await vi.waitFor(() => expect(kinds()).toEqual(['token', 'revoke']))
  })

  it('says so when the browser cannot be opened', async () => {
    const app = service({ openExternal: () => Promise.reject(new Error('no browser')) })
    expect(await failure(app.connect())).toMatchObject({ code: 'failed', message: expect.stringContaining('browser') })
  })

  it('ends the new sign-in if it cannot be stored, but never the one before it', async () => {
    const set = secrets.set
    const locked = () => {
      throw new Error('keychain locked')
    }
    secrets.set = locked
    const app = service()
    expect((await failure(app.connect())).code).toBe('failed')
    expect(app.connection()).toBeNull()
    expect((await tab()).html).toContain('You are not signed in')
    await vi.waitFor(() => expect(kinds()).toEqual(['token', 'revoke']))
    expect(discord.received.at(-1)!.form).toMatchObject({ token_type_hint: 'refresh_token', client_id: discord.bot.appId })

    secrets.set = set
    const connection = await app.connect()
    const seen = news(app)
    secrets.set = locked
    expect((await failure(app.connect())).code).toBe('failed')
    expect(app.connection()).toEqual(connection)
    expect(seen).toEqual([])
    expect(kinds().filter((kind) => kind === 'revoke')).toHaveLength(1)
  })
})

describe('one attempt at a time', () => {
  it('a second connect cancels the first and takes over its port', async () => {
    const port = await freePort()
    const answers = [ignore, browse]
    const app = service({ ports: [port], openExternal: (url) => answers.shift()!(url) })
    const first = failure(app.connect())
    await vi.waitFor(() => expect(opened).toHaveLength(1))
    const second = app.connect()
    expect((await first).code).toBe('cancelled')
    expect(await second).toMatchObject({ status: 'ok' })
    expect(opened.map((url) => redirectOf(url).port)).toEqual([String(port), String(port)])
  })

  it('cancelling right after a second connect stops both', async () => {
    const app = service({ openExternal: ignore })
    const both = [failure(app.connect()), failure(app.connect())]
    app.cancelConnect()
    expect((await Promise.all(both)).map((error) => error.code)).toEqual(['cancelled', 'cancelled'])
  })
})

describe('the listener on this computer', () => {
  it('moves on to the next port when one is taken, and gives up when all are', async () => {
    const blocker = await new Promise<Server>((done) => {
      const server = createServer().listen(0, '127.0.0.1', () => done(server))
    })
    const taken = (blocker.address() as AddressInfo).port
    const free = await freePort()
    await service({ ports: [taken, free] }).connect()
    expect(redirectOf(opened[0]!).port).toBe(String(free))
    expect((await failure(service({ ports: [taken] }).connect())).code).toBe('failed')
    blocker.close()
  })

  it('ignores requests that are not the answer it is waiting for', async () => {
    const app = service({ openExternal: ignore })
    const pending = app.connect()
    await vi.waitFor(() => expect(opened).toHaveLength(1))
    const callback = redirectOf(opened[0]!)
    await browse(new URL('/favicon.ico', callback).toString())
    await browse(`${callback}?code=x`)
    await browse(`${callback}?code=x&state=${'A'.repeat(43)}`)
    expect(tabs.map(({ status }) => status)).toEqual([404, 400, 400])
    expect(kinds()).toEqual([])
    await fetch(opened[0]!)
    expect(await pending).toMatchObject({ status: 'ok' })
  })

  it('gives a tab that loads the address twice the same outcome', async () => {
    const app = service({
      openExternal: async (url) => {
        const { headers } = await fetch(url, { redirect: 'manual' })
        await Promise.all([browse(headers.get('location')!), browse(headers.get('location')!)])
      },
    })
    await app.connect()
    await vi.waitFor(() => expect(tabs.map(({ status }) => status)).toEqual([200, 200]))
    expect(kinds().filter((kind) => kind === 'token')).toHaveLength(1)
  })

  it('closes at once, even with an idle keep-alive connection open', async () => {
    const agent = new Agent({ keepAlive: true })
    const app = service({
      openExternal: async (url) => {
        const { hostname, port } = redirectOf(url)
        openSocket({ host: hostname, port: Number(port) }).on('error', () => undefined) // connects and says nothing
        await new Promise<void>((done) => get({ hostname, port, path: '/other', agent }, (response) => response.resume().on('end', done)))
        await browse(url)
      },
    })
    await app.connect()
    expect(await portIsFree(Number(redirectOf(opened[0]!).port))).toBe(true)
    agent.destroy()
  })

  it('survives the tab being closed while Discord is answering', async () => {
    discord.failNext('hang', 'token')
    const app = service({
      openExternal: async (url) => {
        const { headers } = await fetch(url, { redirect: 'manual' })
        const loading = httpRequest(headers.get('location')!).on('error', () => undefined)
        loading.end()
        await vi.waitFor(() => expect(kinds()).toEqual(['token']))
        loading.destroy()
        app.cancelConnect()
      },
    })
    expect((await failure(app.connect())).code).toBe('cancelled')
  })

  it('escapes what it shows', () => {
    expect(problemPage('<img src=x onerror="alert(1)">')).not.toContain('<img')
  })
})

describe('staying signed in', () => {
  const later = (ms: number): void => void vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + ms })
  const renewals = () => discord.received.filter(({ kind, form }) => kind === 'token' && form!.grant_type === 'refresh_token')

  it('renews shortly before the sign-in runs out, and not earlier', async () => {
    const app = service()
    await app.connect()
    const first = kept()
    later(7 * DAY - 6 * 60_000)
    expect(await app.access()).toEqual({ ok: true, token: first.accessToken })
    const seen = news(app)
    later(2 * 60_000)
    const renewed = await app.access()
    expect(renewed).toEqual({ ok: true, token: kept().accessToken })
    expect(kept()).toMatchObject({ expiresAt: Date.now() + 7 * DAY, name: 'Robin', mainId: GUILD })
    expect([kept().accessToken === first.accessToken, kept().refreshToken === first.refreshToken]).toEqual([false, false])
    expect(renewals()).toHaveLength(1)
    expect(renewals()[0]!.form).toEqual({ grant_type: 'refresh_token', client_id: discord.bot.appId, refresh_token: first.refreshToken })
    expect(seen).toEqual([]) // nothing that anybody can see has changed
    expect(await service().access()).toEqual(renewed)
  })

  it('renews once for everybody who asks at the same time', async () => {
    const app = service()
    await app.connect()
    later(8 * DAY)
    const answers = await Promise.all([app.access(), app.access(), app.refresh().then(() => app.access()), app.access()])
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1)
    expect(renewals()).toHaveLength(1)
  })

  it('stores the new sign-in before anybody uses it, and goes on when that fails', async () => {
    const app = service()
    await app.connect()
    later(8 * DAY)
    secrets.set = () => {
      throw new Error('disk full')
    }
    const { refreshToken } = kept()
    expect(await app.access()).toMatchObject({ ok: true })
    later(8 * DAY)
    expect(await app.access()).toMatchObject({ ok: true })
    expect(renewals().map(({ status }) => status)).toEqual([200, 200])
    expect(kept().refreshToken).toBe(refreshToken)
  })

  it('renews a sign-in that was refused early, unless there is a newer one already', async () => {
    const app = service()
    await app.connect()
    const { accessToken } = kept()
    const renewed = await app.access(accessToken)
    expect(renewed).toEqual({ ok: true, token: kept().accessToken })
    expect(await app.access(accessToken)).toEqual(renewed)
    expect(renewals()).toHaveLength(1)
  })

  it('ends when Discord no longer renews it', async () => {
    const app = service()
    await app.connect()
    const seen = news(app)
    discord.endSignIns()
    later(8 * DAY)
    expect(await app.access()).toEqual({ ok: false, reason: 'revoked' })
    expect(await app.access()).toEqual({ ok: false, reason: 'revoked' })
    expect(renewals()).toHaveLength(1)
    expect(seen).toEqual([expect.objectContaining({ status: 'revoked', name: 'Robin', mainId: GUILD })])
    expect(service().connection()!.status).toBe('revoked')
  })

  it.each(['drop', 'server_error', 'rate_limited', 'rejected'] as const)('survives trouble while renewing (%s)', async (problem) => {
    const app = service()
    const connection = await app.connect()
    later(8 * DAY)
    discord.failNext(problem, 'token')
    expect(await app.access()).toEqual({ ok: false, reason: 'offline' })
    expect(app.connection()).toEqual(connection)
    expect(await app.access()).toMatchObject({ ok: true })
  })

  it('does not leave a sign-in behind when the person signs out during a renewal', async () => {
    const app = service()
    await app.connect()
    later(8 * DAY)
    const renewing = app.access()
    await app.disconnect()
    expect(await renewing).toEqual({ ok: false, reason: 'revoked' })
    expect([app.connection(), stored.size]).toEqual([null, 0])
    await vi.waitFor(() => expect(kinds().filter((kind) => kind === 'revoke')).toHaveLength(2))
    vi.useRealTimers()
    for (const token of discord.secrets) expect(await createBotClient({ address: bot.url }).servers(token)).toMatchObject({ ok: false, reason: 'revoked' })
  })

  it('is not possible without anybody signed in', async () => {
    expect(await service().access()).toEqual({ ok: false, reason: 'revoked' })
  })
})

describe('asking for the servers again', () => {
  it('finds new ones, new names and new channels, and only speaks up when something changed', async () => {
    const app = service()
    await app.connect()
    const seen = news(app)
    await app.refresh()
    expect(seen).toEqual([])
    await joinOther()
    discord.bot.servers.set(GUILD, 'Weekend Squad')
    await bot.store.setChannel(GUILD, '5', 'highlights')
    const next = await app.refresh()
    expect(next).toMatchObject({
      mainId: GUILD, servers: [studyGroup(), squad({ name: 'Weekend Squad', channel: 'highlights', channelUrl: `https://discord.com/channels/${GUILD}/5` })],
    })
    expect(seen).toEqual([next])
    expect(service().connection()).toEqual(next)
  })

  it('chooses the first server that turns up', async () => {
    await bot.store.removeChannel(GUILD)
    const app = service()
    expect(await app.connect()).toMatchObject({ servers: [], mainId: null })
    await joinOther()
    expect(await app.refresh()).toMatchObject({ mainId: OTHER })
    await bot.store.setChannel(GUILD, discord.channelId, 'clips')
    expect(await app.refresh()).toMatchObject({ mainId: OTHER, servers: [squad(), studyGroup()] })
  })

  it('keeps showing the main server when it stops working, and never chooses another one by itself', async () => {
    await joinOther()
    const app = service()
    await app.connect()
    app.setMain(OTHER)
    await bot.store.removeChannel(OTHER)
    expect(await app.refresh()).toMatchObject({ mainId: OTHER, servers: [squad(), studyGroup({ problem: 'no_channel' })] })
    app.setMain(GUILD)
    expect(await app.refresh()).toMatchObject({ mainId: GUILD, servers: [squad()] })
    await joinOther()
    app.setMain((await app.refresh())!.servers[1]!.id)
    await bot.store.removeChannel(OTHER)
    await app.refresh()
    await joinOther()
    expect(await app.refresh()).toMatchObject({ mainId: OTHER, servers: [squad(), studyGroup()] })
  })

  it('clears what the upload queue found out, once the service says otherwise', async () => {
    const app = service()
    await app.connect()
    const seen = news(app)
    app.markServer(GUILD, 'no_channel')
    app.markServer(GUILD, 'no_channel')
    app.markServer('5', 'no_channel')
    expect(seen).toEqual([expect.objectContaining({ servers: [squad({ problem: 'no_channel' })], mainId: GUILD })])
    expect(service().connection()!.servers[0]!.problem).toBe('no_channel')
    expect((await app.refresh())!.servers).toEqual([squad()])

    app.markServer(GUILD, 'not_allowed')
    discord.bot.members.clear()
    expect((await app.refresh())!.servers).toEqual([squad({ problem: 'not_allowed' })])
  })

  it('asks once for everybody at the same time', async () => {
    const counted = botThat()
    const app = service({ bot: counted })
    await app.connect()
    expect(await Promise.all([app.refresh(), app.refresh()])).toEqual([app.connection(), app.connection()])
    expect(counted.asked).toHaveLength(2)
    await app.refresh()
    expect(counted.asked).toHaveLength(3)
  })

  it('renews a sign-in that ended early, once', async () => {
    const app = service()
    const connection = await app.connect()
    discord.expireSignIns()
    expect(await app.refresh()).toEqual(connection)
    expect(kinds()).toEqual(['token', 'token'])
  })

  it.each<[string, () => BotClient | undefined]>([
    ['the renewal is refused', () => void discord.endSignIns()],
    ['the renewed one does not work either', () => botThat({ ok: true, personId: discord.person.id, name: 'Robin', servers: [squad()] }, { reason: 'revoked' }, { reason: 'revoked' })],
  ])('knows that the sign-in is over when %s', async (how, prepare) => {
    const app = service(how.startsWith('the renewed') ? { bot: prepare()! } : {})
    await app.connect()
    if (how.startsWith('the renewal')) prepare()
    expect(await app.refresh()).toMatchObject({ status: 'revoked', servers: [squad()], mainId: GUILD })
    const asked = discord.received.length
    expect(await app.refresh()).toMatchObject({ status: 'revoked' })
    expect(discord.received).toHaveLength(asked)
  })

  it.each([['offline', 'offline'], ['rate_limited', 'rate_limited'], ['rejected', 'failed']] as const)('changes nothing when the answer is "%s"', async (reason, code) => {
    const app = service({ bot: botThat({ ok: true, personId: discord.person.id, name: 'Robin', servers: [squad()] }, { reason }) })
    const connection = await app.connect()
    const seen = news(app)
    expect((await failure(app.refresh())).code).toBe(code)
    expect(app.connection()).toEqual(connection)
    expect(seen).toEqual([])
  })

  it('ignores an answer that arrives after signing out, or for somebody else', async () => {
    let answer!: (result: ServersResult) => void
    const slow = () => new Promise<ServersResult>((done) => (answer = done))
    const known: ServersResult = { ok: true, personId: discord.person.id, name: 'Robin', servers: [squad()] }
    const app = service({ bot: botThat(known, slow(), { ...known, name: 'Sam' }) })
    await app.connect()
    const asking = app.refresh()
    await app.disconnect()
    await app.connect()
    answer({ ok: true, personId: discord.person.id, name: 'Robin', servers: [] })
    expect(await asking).toMatchObject({ name: 'Sam', servers: [squad()] })
    expect(app.connection()).toMatchObject({ name: 'Sam', servers: [squad()] })
  })

  it('has nothing to ask while nobody is signed in', async () => {
    expect(await service().refresh()).toBeNull()
    expect(discord.received).toEqual([])
  })
})

describe('signing out', () => {
  it('forgets everything here first, then ends the sign-in at Discord, also when offline', async () => {
    const app = service()
    await app.connect()
    const { accessToken, refreshToken } = kept()
    const seen: unknown[] = []
    app.onChange((connection) => seen.push(connection, app.connection(), stored.size, kinds().includes('revoke')))
    await app.disconnect()
    expect(seen).toEqual([null, null, 0, false])
    expect(discord.received.at(-1)).toMatchObject({ kind: 'revoke', status: 200, form: { token: refreshToken, client_id: discord.bot.appId } })
    expect(await createBotClient({ address: bot.url }).servers(accessToken)).toMatchObject({ ok: false, reason: 'revoked' })
    await app.disconnect() // nothing to do
    expect(kinds()).toEqual(['token', 'revoke'])

    await service().connect()
    const offline = service({ apiBase: 'http://127.0.0.1:1' })
    expect(offline.connection()).not.toBeNull()
    await offline.disconnect()
    expect([offline.connection(), stored.size]).toEqual([null, 0])
  })

  it('remembers that the sign-in no longer works, even if that cannot be stored', async () => {
    const app = service()
    await app.connect()
    const statuses: (string | undefined)[] = []
    app.onChange((connection) => statuses.push(connection?.status))
    app.markRevoked()
    app.markRevoked()
    expect(statuses).toEqual(['revoked'])
    expect(service().connection()!.status).toBe('revoked')

    const other = service()
    await other.connect()
    secrets.set = () => {
      throw new Error('disk full')
    }
    other.markRevoked()
    expect(other.connection()!.status).toBe('revoked')
  })
})

describe('a connection from a version without the bot', () => {
  const old = (): string => {
    const { id, token, guildId, channelId } = discord.hook
    return JSON.stringify({ hook: { id, token, guildId, channelId }, label: 'Friends', status: 'ok', connectedAt: 5 })
  }
  const moved = { name: '', status: 'moved', connectedAt: 5, servers: [], mainId: null }
  beforeEach(() => void stored.set('discord', old()))

  it('is shown as moved and cannot post', async () => {
    const app = service()
    expect(app.connection()).toEqual(moved)
    expect(await app.access()).toEqual({ ok: false, reason: 'revoked' })
    expect(await app.refresh()).toEqual(moved)
    expect(() => app.setMain(GUILD)).toThrow(AppError)
    app.markRevoked()
    app.markServer(GUILD, 'no_channel')
    expect(app.connection()).toEqual(moved)
    expect(stored.get('discord')).toBe(old())
    expect(discord.received).toEqual([])
    expect(logged).toEqual([])
  })

  it('stays until somebody has signed in, and then its old address is removed from Discord', async () => {
    const app = service()
    discord.failNext('denied')
    await failure(app.connect())
    expect([app.connection(), stored.get('discord'), discord.webhooks.size]).toEqual([moved, old(), 1])

    expect(await app.connect()).toMatchObject({ status: 'ok', name: 'Robin' })
    await vi.waitFor(() => expect(discord.webhooks.size).toBe(0))
    expect(stored.get('discord')).not.toContain(discord.hook.token)
    expect(service().connection()).toEqual(app.connection())
  })

  it.each([[undefined, 0], ['drop', 1]] as const)('can be removed without signing in (%s)', async (problem, left) => {
    const app = service()
    const seen = news(app)
    if (problem) discord.failNext(problem, 'delete')
    await app.disconnect()
    expect([app.connection(), stored.size, seen, discord.webhooks.size]).toEqual([null, 0, [null], left])
    expect(kinds()).toEqual(['delete'])
  })
})

describe('damaged stored data counts as not connected', () => {
  it.each([
    ['not JSON', 'SECRET-VALUE{'],
    ['another shape', '{"hook":{"id":"1"}}'],
    ['null', 'null'],
    ['a list', '[]'],
    ['a strange old id', JSON.stringify({ hook: { id: '../1', token: 'SECRET-VALUE', guildId: null, channelId: null }, label: 'x', status: 'ok', connectedAt: 1 })],
    ['half a sign-in', JSON.stringify({ accessToken: 'SECRET-VALUE', expiresAt: 1, name: 'x', servers: [], mainId: null, status: 'ok', connectedAt: 1 })],
    ['strange servers', JSON.stringify({ accessToken: 'SECRET-VALUE', refreshToken: 'x', expiresAt: 1, name: 'x', servers: [null], mainId: null, status: 'ok', connectedAt: 1 })],
  ])('%s', (_name, text) => {
    stored.set('discord', text)
    expect(service().connection()).toBeNull()
    expect(logged).toHaveLength(1)
    expect(logged[0]).not.toContain('SECRET-VALUE')
  })

  it('unreadable by the system keychain', () => {
    secrets.get = () => {
      throw new Error('cannot decrypt')
    }
    expect(service().connection()).toBeNull()
  })
})

const freePort = (): Promise<number> =>
  new Promise((done) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      server.close(() => done(port))
    })
  })
