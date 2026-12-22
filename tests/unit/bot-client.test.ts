import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { truncateSync } from 'node:fs'
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createBotClient } from '../../src/main/discord/botClient'
import type { BotClient } from '../../src/main/contracts'
import { startBotService, type BotService } from '../helpers/botService'
import { GUILD, startFakeDiscord, type Failure, type FakeDiscord } from '../helpers/fakeDiscord'

const MB = 1024 * 1024
const NAME = 'My secret clip.mp4'
let discord: FakeDiscord
let bot: BotService
let client: BotClient
let token: string
let folder: string
const servers: Server[] = []

async function start(limitBytes?: number): Promise<void> {
  discord = await startFakeDiscord({ limitBytes })
  bot = await startBotService(discord)
  await bot.store.setChannel(GUILD, discord.channelId, 'clips')
  token = discord.bot.addPerson({ id: '123456789' })
  client = createBotClient({ address: bot.url })
}
const stop = async (): Promise<void> => {
  await bot.close()
  await discord.close()
}

beforeEach(async () => {
  await start()
  folder = await mkdtemp(join(tmpdir(), 'clipline-bot-'))
})
afterEach(async () => {
  await stop()
  for (const server of servers.splice(0)) {
    server.close()
    server.closeAllConnections()
  }
  await rm(folder, { recursive: true, force: true })
})

async function clipFile(bytes: number): Promise<{ path: string; sha256: string }> {
  const path = join(folder, NAME)
  const data = Buffer.alloc(bytes)
  for (let i = 0; i < bytes; i += 997) data[i] = i % 251
  await writeFile(path, data)
  return { path, sha256: createHash('sha256').update(data).digest('hex') }
}

interface Extra { name?: string; message?: string; client?: BotClient; server?: string; onProgress?: (fraction: number) => void; signal?: AbortSignal }
const upload = (path: string, { name = NAME, message = 'Nice one', ...extra }: Extra = {}) =>
  (extra.client ?? client).sendClip(
    token,
    extra.server ?? GUILD,
    { path, name, message },
    { signal: extra.signal ?? new AbortController().signal, onProgress: extra.onProgress ?? (() => undefined) },
  )
const posted = () => discord.received.filter(({ kind }) => kind === 'file')

/** A server with one fixed behaviour, for answers that the bot service itself does not give. */
async function serve(listener: RequestListener, idleTimeoutMs = 150): Promise<BotClient> {
  const server = createServer(listener)
  servers.push(server)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return createBotClient({ address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, idleTimeoutMs })
}
const answering = (status: number, headers: Record<string, string>, body: string): Promise<BotClient> =>
  serve((request, response) => {
    request.resume()
    response.writeHead(status, headers).end(body)
  })

function expectNoSecrets(result: unknown): void {
  const text = JSON.stringify(result)
  for (const secret of [token, NAME, 'Nice one', Buffer.from(NAME).toString('base64url').slice(0, 12)]) expect(text).not.toContain(secret)
}

describe('servers', () => {
  it('lists those with a clips channel by name, with a link and what is wrong', async () => {
    const [zoo, blocked, quiet] = ['300000000000000001', '300000000000000002', '300000000000000003']
    for (const [id, name] of [[zoo, 'Zoo'], [blocked, 'älpha'], [quiet, 'No bot here']] as const) {
      discord.bot.servers.set(id, name)
      discord.bot.members.set(`${id}/123456789`, {})
    }
    await bot.store.setChannel(zoo, '400000000000000001', null)
    await bot.store.setChannel(blocked, '400000000000000002', 'clips')
    await bot.store.block(blocked, '123456789')
    expect(await client.servers(token)).toEqual({
      ok: true, personId: '123456789', name: 'Robin',
      servers: [
        { id: blocked, name: 'älpha', channel: 'clips', channelUrl: `https://discord.com/channels/${blocked}/400000000000000002`, problem: 'not_allowed' },
        { id: GUILD, name: 'Friday Night Squad', channel: 'clips', channelUrl: `https://discord.com/channels/${GUILD}/${discord.channelId}`, problem: null },
        { id: zoo, name: 'Zoo', channel: null, channelUrl: `https://discord.com/channels/${zoo}/400000000000000001`, problem: null },
      ],
    })
  })

  it('says when the sign-in is over', async () => {
    discord.endSignIns()
    const result = await client.servers(token)
    expect(result).toMatchObject({ ok: false, reason: 'revoked' })
    expectNoSecrets(result)
  })

  it.each<[string, number, Record<string, string>, string, object]>([
    ['busy', 429, { 'X-Error': 'rate_limited' }, '', { reason: 'rate_limited' }],
    ['not ready', 503, { 'X-Error': 'not_ready' }, '', { reason: 'offline' }],
    ['an answer that makes no sense here', 409, { 'X-Error': 'no_channel' }, '', { reason: 'rejected' }],
    ['another program at that address', 200, {}, '<html>', { reason: 'offline' }],
    ['an answer that was cut off', 200, {}, '{"name":"Robin","servers":[{"id":"1"', { reason: 'offline' }],
  ])('%s', async (_name, status, headers, body, expected) => {
    expect(await (await answering(status, headers, body)).servers(token)).toMatchObject({ ok: false, ...expected })
  })

  it('leaves out entries it cannot use', async () => {
    const other = await answering(200, {}, JSON.stringify({ id: '5', name: 'Robin', servers: [null, 5, { id: '../1', name: 'x' }, { id: '7' }, { id: '8', name: 'Odd', channelId: 'x', blocked: 'yes' }] }))
    expect(await other.servers(token)).toEqual({ ok: true, personId: '5', name: 'Robin', servers: [{ id: '8', name: 'Odd', channel: null, channelUrl: null, problem: null }] })
  })
})

describe('sending a clip', () => {
  it('delivers it unchanged, with an exact length and rising progress', async () => {
    const clip = await clipFile(3 * MB + 17)
    const progress: number[] = []
    const result = await upload(clip.path, { onProgress: (fraction) => progress.push(fraction) })
    expect(result).toEqual({ ok: true, messageId: expect.stringMatching(/^\d+$/), channelId: discord.channelId })
    const [sent] = posted()
    expect(sent!.file).toEqual({ name: NAME, type: 'video/mp4', size: 3 * MB + 17, sha256: clip.sha256 })
    expect(sent!.payload).toEqual({ content: 'Nice one\n-# Clip by <@123456789>', allowed_mentions: { parse: [] } })
    expect(progress.length).toBeGreaterThan(10)
    expect(progress).toEqual([...progress].sort((a, b) => a - b))
    expect(progress.at(-1)).toBe(1)
    expect(progress.filter((fraction) => fraction === 1)).toHaveLength(1)
  })

  it('announces the size, says who it is and asks before sending', async () => {
    const seen: Record<string, unknown>[] = []
    const other = await serve((request, response) => {
      seen.push({ method: request.method, url: request.url, ...request.headers })
      request.resume().on('end', () => response.writeHead(200).end('{"messageId":"1","channelId":"2"}'))
    })
    expect(await upload((await clipFile(1000)).path, { client: other })).toEqual({ ok: true, messageId: '1', channelId: '2' })
    expect(seen).toMatchObject([{
      method: 'POST', url: `/v1/servers/${GUILD}/clips`, 'content-length': '1000', authorization: `Bearer ${token}`, expect: '100-continue',
      'user-agent': expect.stringMatching(/^DiscordBot \(.+, .+\)/),
      'x-clip': Buffer.from(JSON.stringify({ name: NAME, message: 'Nice one' })).toString('base64url'),
    }])
    expect(seen[0]!['transfer-encoding']).toBeUndefined()
  })

  it.each([
    ['my "best" clip.mp4', 'my _best_ clip.mp4'],
    ['a\r\nContent-Type: text/html\r\n\r\nb.mp4', 'a__Content-Type: text_html____b.mp4'],
    ['..\\..\\evil/clip.mp4', '.._.._evil_clip.mp4'],
    ['día 日本語 🎮.mp4', 'día 日本語 🎮.mp4'],
    ['\ud83d.mp4', '_.mp4'],
  ])('sends the name %j safely', async (name, expected) => {
    const { path } = await clipFile(1000)
    expect(await upload(path, { name })).toMatchObject({ ok: true })
    expect(posted()[0]!.file).toMatchObject({ name: expected, size: 1000 })
  })

  it.each([
    ['Screenshot.png', 'image/png'],
    ['frame.JPG', 'image/jpeg'],
    ['Recording.mkv', 'video/x-matroska'],
  ])('is shown for what it is: %s', async (name, type) => {
    const { path } = await clipFile(1000)
    expect(await upload(path, { name })).toMatchObject({ ok: true })
    expect(posted()[0]!.file).toMatchObject({ name, type })
  })

  it('reports a name that is not a clip as refused', async () => {
    const { path } = await clipFile(1000)
    for (const name of ['odd.xyz', '']) expect(await upload(path, { name })).toMatchObject({ ok: false, reason: 'rejected', detail: 'HTTP 400, bad_request: not a clip' })
  })

  it('has room for the longest message in any language', async () => {
    const { path } = await clipFile(1000)
    expect(await upload(path, { message: '語'.repeat(1900) })).toMatchObject({ ok: true })
    expect(posted()[0]!.content).toMatch(/^語{1900}\n/)
  })

  it('never holds a large clip in memory', async () => {
    const path = join(folder, 'large.mp4')
    const handle = await open(path, 'w')
    await handle.truncate(300 * MB)
    await handle.close()
    let arrived = 0
    const other = await serve((request, response) => {
      request.on('data', (part: Buffer) => (arrived += part.length)).on('end', () => response.writeHead(200).end('{}'))
    }, 10_000)
    setFlagsFromString('--expose-gc')
    const collectGarbage = runInNewContext('gc') as () => void
    const inUse = (): number => (collectGarbage(), process.memoryUsage().arrayBuffers)
    const before = inUse()
    let peak = 0
    expect(await upload(path, { client: other, onProgress: () => (peak = Math.max(peak, inUse() - before)) })).toMatchObject({ ok: true })
    expect(arrived).toBe(300 * MB)
    expect(peak).toBeLessThan(10 * MB)
  })

  it('still works when the server ignores or refuses being asked first', async () => {
    const { path } = await clipFile(MB)
    const statuses: number[] = []
    const reply: RequestListener = (request, response) => void request.resume().on('end', () => {
      statuses.push(200)
      response.writeHead(200).end('{"messageId":"1","channelId":"2"}')
    })
    const ignoring = await serve(reply, 5000)
    servers.at(-1)!.on('checkContinue', reply)
    expect(await upload(path, { client: ignoring })).toMatchObject({ ok: true })
    const refusing = await serve(reply, 5000)
    servers.at(-1)!.on('checkContinue', (_request, response) => {
      statuses.push(417)
      response.writeHead(417).end()
    })
    expect(await upload(path, { client: refusing })).toMatchObject({ ok: true })
    expect(statuses).toEqual([200, 417, 200])
  })

  it('reports a missing, empty or shrinking file as refused, without retrying', async () => {
    expect(await upload(join(folder, 'gone.mp4'))).toMatchObject({ ok: false, reason: 'rejected', detail: expect.stringContaining('ENOENT') })
    expect(await upload((await clipFile(0)).path)).toMatchObject({ ok: false, reason: 'rejected', detail: 'The file is empty' })
    expect(discord.received).toEqual([])
    const { path } = await clipFile(8 * MB)
    const result = await upload(path, { onProgress: () => truncateSync(path, MB) })
    expect(result).toMatchObject({ ok: false, reason: 'rejected', detail: expect.stringContaining('shorter') })
    expectNoSecrets(result)
  })
})

describe('refusals', () => {
  it.each<[Failure, object]>([
    ['too_big', { reason: 'too_big' }],
    ['server_error', { reason: 'offline' }],
    ['rejected', { reason: 'rejected' }],
    ['drop', { reason: 'offline' }],
    ['rate_limited', { reason: 'rate_limited', retryAfterMs: 350 }],
    ['address_blocked', { reason: 'rate_limited', retryAfterMs: 7000, detail: 'HTTP 429, rate_limited: HTTP 429, address blocked' }],
  ])('from Discord: %s', async (failure, expected) => {
    const { path } = await clipFile(2 * MB)
    discord.failNext(failure)
    const result = await upload(path)
    expect(result).toMatchObject({ ok: false, ...expected })
    expectNoSecrets(result)
    expect(await upload(path)).toMatchObject({ ok: true })
  })

  it.each<[string, () => unknown, string]>([
    ['the sign-in is over', () => discord.endSignIns(), 'revoked'],
    ['no channel is chosen', () => bot.store.removeChannel(GUILD), 'no_channel'],
    ['the channel was deleted', () => discord.bot.channels.clear(), 'no_channel'],
    ['the bot may not post there', () => discord.bot.channels.set(discord.channelId, 'no_permission'), 'no_channel'],
    ['the bot was removed', () => discord.bot.absentFrom.add(GUILD), 'no_channel'],
    ['the person left', () => discord.bot.members.clear(), 'not_allowed'],
    ['the person is new there', () => discord.bot.members.set(`${GUILD}/123456789`, { pending: true }), 'not_allowed'],
    ['the person is timed out', () => discord.bot.members.set(`${GUILD}/123456789`, { communication_disabled_until: '2999-01-01T00:00:00Z' }), 'not_allowed'],
    ['the person is blocked', () => bot.store.block(GUILD, '123456789'), 'not_allowed'],
  ])('%s', async (_name, change, reason) => {
    await change()
    const result = await upload((await clipFile(2 * MB)).path)
    expect(result).toMatchObject({ ok: false, reason })
    expectNoSecrets(result)
    expect(posted().filter(({ status }) => status === 200)).toEqual([])
  })

  it('too many clips in one hour: waits until the next one', async () => {
    const hour = Math.floor(Date.now() / 3_600_000)
    for (let i = 0; i < 60; i++) await bot.store.countUpload(GUILD, '123456789', hour)
    const result = await upload((await clipFile(1000)).path)
    expect(result).toMatchObject({ ok: false, reason: 'rate_limited', detail: 'HTTP 429, too_many' })
    expect((result as { retryAfterMs: number }).retryAfterMs).toBeGreaterThan(0)
    expect((result as { retryAfterMs: number }).retryAfterMs).toBeLessThanOrEqual(3_600_000)
  })

  it("applies the server's own size limit", async () => {
    const { path } = await clipFile(20 * MB + 1)
    expect(await upload(path)).toMatchObject({ ok: false, reason: 'too_big' })
    expect(posted()).toEqual([])
    await stop()
    await start(MB)
    expect(await upload((await clipFile(MB)).path)).toMatchObject({ ok: true })
    expect(await upload((await clipFile(MB + 1)).path)).toMatchObject({ ok: false, reason: 'too_big' })
  })

  it.each<[string, RequestListener]>([
    ['before it began, then hung up', (request, response) => {
      response.writeHead(413, { 'X-Error': 'too_big' }).end('{"error":"too_big"}')
      response.once('finish', () => request.socket.destroy())
    }],
    ['half-way', (request, response) => void once(request, 'data').then(() => {
      request.pause()
      response.writeHead(413, { 'X-Error': 'too_big' }).end('{"error":"too_big"}')
    })],
    ['half-way, and the reason was cut off', (request, response) => void once(request, 'data').then(() => {
      request.pause()
      response.writeHead(409, { 'X-Error': 'too_big', 'Content-Length': '500' }).write('{"err', () => request.socket.destroySoon())
    })],
  ])('says why an upload was refused %s', async (_name, listener) => {
    const { path } = await clipFile(12 * MB)
    const other = await serve(listener, 5000)
    for (let round = 0; round < 40; round++) expect(await upload(path, { client: other }), `round ${round}`).toMatchObject({ ok: false, reason: 'too_big' })
  })

  it.each<[string, number, Record<string, string>, string, object]>([
    ['believes the header more than the body', 409, { 'X-Error': 'no_channel' }, '{"error":"blocked"}', { reason: 'no_channel' }],
    ['makes do with the body', 403, {}, '{"error":"blocked"}', { reason: 'not_allowed' }],
    ['uses the exact wait', 429, { 'X-Error': 'too_many', 'Retry-After': '2' }, '{"error":"too_many","retryAfterMs":1500}', { reason: 'rate_limited', retryAfterMs: 1500 }],
    ['uses the Retry-After header when the body has no time', 429, { 'X-Error': 'rate_limited', 'Retry-After': '2' }, '', { reason: 'rate_limited', retryAfterMs: 2000 }],
    ['has a default wait', 429, { 'X-Error': 'rate_limited' }, '', { reason: 'rate_limited', retryAfterMs: 5000 }],
    ['any 413 is about the size', 413, {}, '<html>', { reason: 'too_big' }],
    ['its own code counts more than the status', 502, { 'X-Error': 'rejected' }, '', { reason: 'rejected' }],
    ['a failure inside the service', 500, {}, '{"error":"failed"}', { reason: 'offline' }],
    ['a code from a newer service', 400, { 'X-Error': 'brand_new' }, '', { reason: 'rejected', detail: 'HTTP 400' }],
    ['a newer code for something that passes', 503, { 'X-Error': 'brand_new' }, '', { reason: 'offline' }],
    ['an address that does not exist', 404, {}, '{"error":"not_found"}', { reason: 'rejected' }],
    ['a sign-in that somebody else did not like', 401, {}, '', { reason: 'rejected' }],
    ['a word that every object knows', 400, { 'X-Error': 'constructor' }, '', { reason: 'rejected', detail: 'HTTP 400' }],
    ['a timeout', 408, {}, '', { reason: 'offline' }],
    ['the host: too many requests today', 429, {}, 'error code: 1027', { reason: 'offline', detail: 'HTTP 429' }],
    ['the host: too many requests at once', 429, { 'Retry-After': '30' }, '<html>error 1015</html>', { reason: 'offline' }],
    ['the host: too much computing', 503, {}, 'error code: 1102', { reason: 'offline' }],
    ['the host: a check for robots', 403, {}, '<html>blocked</html>', { reason: 'offline' }],
  ])('%s', async (_name, status, headers, body, expected) => {
    const other = await answering(status, headers, body)
    expect(await upload((await clipFile(1000)).path, { client: other })).toMatchObject({ ok: false, ...expected })
  })

  it('never repeats the sign-in, the name or the message, whatever the answer says', async () => {
    const { path } = await clipFile(1000)
    for (const detail of [`bad header Bearer ${token}`, `no such file ${NAME}`, token, 'Nice one!', 'x'.repeat(30), 'a '.repeat(80)]) {
      for (const code of ['rejected', 'blocked', detail]) {
        const other = await answering(400, {}, JSON.stringify({ error: code, detail }))
        const result = await upload(path, { client: other })
        expect(result).toMatchObject({ ok: false, detail: code === detail ? 'HTTP 400' : `HTTP 400, ${code}` })
        expectNoSecrets(result)
      }
    }
  })

  it('counts a success it cannot read as posted, so the clip is not sent twice', async () => {
    const { path } = await clipFile(1000)
    for (const body of ['oops', '', '{"messageId":5,"channelId":"/x"}']) {
      expect(await upload(path, { client: await answering(200, {}, body) })).toEqual({ ok: true, messageId: null, channelId: null })
    }
  })
})

describe('connection trouble', () => {
  it('reports offline when nothing answers at that address', async () => {
    const { path } = await clipFile(1000)
    await bot.close()
    for (const result of [await client.servers(token), await upload(path)]) {
      expect(result).toMatchObject({ ok: false, reason: 'offline', detail: expect.stringContaining('ECONNREFUSED') })
      expectNoSecrets(result)
    }
    bot = await startBotService(discord)
  })

  it('gives up after silence, but not on a slow connection that keeps moving', async () => {
    const { path } = await clipFile(1000)
    const silent = await serve(() => undefined, 100)
    for (const result of [await silent.servers(token), await upload(path, { client: silent })]) {
      expect(result).toMatchObject({ ok: false, reason: 'offline', detail: expect.stringContaining('ETIMEDOUT') })
    }
    const slow = await serve((request, response) => {
      request.resume()
      const answer = JSON.stringify({ messageId: '1', channelId: '2' })
      let at = 0
      const timer = setInterval(() => {
        response.write(answer.slice(at, (at += 4)))
        if (at >= answer.length) clearInterval(timer), response.end()
      }, 50)
    })
    expect(await upload(path, { client: slow })).toEqual({ ok: true, messageId: '1', channelId: '2' })
  })
})

describe('stopping', () => {
  it('rejects with an AbortError before, during and while waiting for the answer', async () => {
    const { path } = await clipFile(8 * MB)
    await expect(upload(path, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
    expect(discord.received).toHaveLength(0)

    const during = new AbortController()
    await expect(upload(path, { signal: during.signal, onProgress: () => during.abort() })).rejects.toMatchObject({ name: 'AbortError' })

    const waiting = new AbortController()
    const silent = await serve((request) => void request.resume().on('end', () => setTimeout(() => waiting.abort(), 20)), 5000)
    await expect(upload(path, { signal: waiting.signal, client: silent })).rejects.toMatchObject({ name: 'AbortError' })

    expect(await upload(path)).toMatchObject({ ok: true })
  })
})
