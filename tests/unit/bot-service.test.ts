import { createHash, randomBytes } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Host } from '../../bot/src/host'
import { startBotService, type BotService } from '../helpers/botService'
import { GUILD, startFakeDiscord, type FakeDiscord } from '../helpers/fakeDiscord'

const MIB = 1024 * 1024
let discord: FakeDiscord
let bot: BotService

const start = async (change?: Partial<Host>): Promise<void> => {
  bot = await startBotService(discord, change)
}
beforeEach(async () => {
  discord = await startFakeDiscord()
  await start()
})
afterEach(async () => {
  vi.restoreAllMocks()
  await bot.close()
  await discord.close()
})

const sent = (kind: 'file' | 'message' | 'bot') => discord.received.filter((entry) => entry.kind === kind)
const chooseChannel = (channel = discord.channelId, name = 'clips') => ({
  type: 2, guild_id: GUILD,
  data: {
    name: 'clipline', options: [{ name: 'channel', type: 1, options: [{ name: 'channel', type: 7, value: channel }] }],
    resolved: { channels: { [channel]: { id: channel, name } } },
  },
})
const subcommand = (name: string, member?: string) => ({
  type: 2, guild_id: GUILD, data: { name: 'clipline', options: [{ name, type: 1, options: member ? [{ name: 'member', type: 6, value: member }] : [] }] },
})
const channelOf = async (server = GUILD): Promise<string | null> => (await bot.store.server(server, '')).channelId
const command = async (body: unknown, options?: { forged?: boolean }) => {
  const response = await fetch(`${bot.url}/discord`, discord.bot.command(body, options))
  const text = await response.text()
  return { status: response.status, body: text.startsWith('{') ? JSON.parse(text) : text }
}
interface Upload { token?: string; server?: string; bytes?: Uint8Array<ArrayBuffer>; clip?: unknown }
const upload = async ({ token, server = GUILD, bytes = new Uint8Array(1000), clip = { name: 'win.mp4', message: 'Nice' } }: Upload) => {
  const response = await fetch(`${bot.url}/v1/servers/${server}/clips`, {
    method: 'POST', body: bytes,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'X-Clip': Buffer.from(JSON.stringify(clip)).toString('base64url') },
  })
  return { status: response.status, body: await response.json() }
}

describe('getting ready', () => {
  it('registers its commands once, for people who manage the server', async () => {
    for (let i = 0; i < 3; i++) expect(await (await fetch(bot.url)).json()).toEqual({ ready: true })
    expect(discord.bot.commands).toMatchObject([{ name: 'clipline', default_member_permissions: '32', contexts: [0] }, { type: 3, name: 'Remove clip', contexts: [0] }])
    expect(discord.bot.commands?.[1]).not.toHaveProperty('default_member_permissions')
    expect(sent('bot').map(({ target }) => target)).toEqual(['/applications/@me', `/applications/${discord.bot.appId}/commands`])
  })

  it.each([
    ['is missing', { botToken: '' }, 'the bot token is missing'],
    ['is wrong', { botToken: 'wrong' }, 'Discord does not know this bot token'],
    ['belongs to another application', { appId: '1' }, 'the bot token belongs to another application'],
  ])('says so when the token %s, without asking Discord over and over', async (_, change, detail) => {
    await bot.close()
    await start(change)
    const first = await fetch(bot.url)
    expect([first.status, await first.json()]).toEqual([503, { error: 'not_ready', detail }])
    const requests = discord.received.length
    expect((await fetch(bot.url)).status).toBe(503)
    expect(discord.received).toHaveLength(requests)
  })
})

describe('commands', () => {
  it('answers Discord’s check of the address', async () => {
    expect(await command({ type: 1 })).toEqual({ status: 200, body: { type: 1 } })
  })

  it.each([{ type: 1 }, chooseChannel('345626669224982402')])('refuses a request that Discord did not sign', async (body) => {
    expect((await command(body, { forged: true })).status).toBe(401)
    expect((await fetch(`${bot.url}/discord`, { method: 'POST', body: JSON.stringify(body) })).status).toBe(401)
    expect(await channelOf()).toBeNull()
  })

  it('chooses the clips channel and says hello there', async () => {
    const { body } = await command(chooseChannel())
    expect(body).toMatchObject({ type: 4, data: { content: `Done. Clips will be posted in <#${discord.channelId}>.`, flags: 64 } })
    expect(sent('message')).toMatchObject([{ target: discord.channelId, status: 200, payload: { allowed_mentions: { parse: [] } } }])
    expect(await channelOf()).toBe(discord.channelId)
  })

  it('moves to another channel', async () => {
    discord.bot.channels.set('777000777', 'ok')
    await command(chooseChannel())
    await command(chooseChannel('777000777'))
    expect(await channelOf()).toBe('777000777')
  })

  it.each([['no_permission', '**Send Messages**'], ['no_files', '**Attach Files**'], ['hidden', '**View Channel**']] as const)(
    'keeps the old channel when something is not allowed in the new one, and says exactly what (%s)', async (state, missing) => {
      discord.bot.channels.set('777000777', state)
      await command(chooseChannel())
      const { body } = await command(chooseChannel('777000777'))
      expect(body.data.content).toContain(`allow Clipline: ${missing}.`)
      expect(sent('message')).toHaveLength(1)
      expect(await channelOf()).toBe(discord.channelId)
    })

  it.each(['server_error', 'address_blocked', 'drop'] as const)('changes nothing when Discord does not take the hello (%s)', async (failure) => {
    await fetch(bot.url)
    discord.failNext(failure)
    expect((await command(chooseChannel())).body.data.content).toContain('nothing was changed')
    expect(await channelOf()).toBeNull()
  })

  it('does nothing outside a server', async () => {
    await command({ ...chooseChannel(), guild_id: undefined })
    expect(sent('message')).toEqual([])
  })

  it('says where clips go and how many people are blocked', async () => {
    const status = async () => (await command(subcommand('status'))).body.data.content
    expect(await status()).toBe('No clips channel is chosen. Use `/clipline channel` to choose one.')
    await command(chooseChannel())
    expect(await status()).toBe(`Clips are posted in <#${discord.channelId}>.`)
    await command(subcommand('block', '1001'))
    await command(subcommand('block', '1001'))
    expect(await status()).toContain('One person is blocked')
    await command(subcommand('block', '1002'))
    expect(await status()).toContain('2 people are blocked')
  })

  it('stops with "off", and still knows who was blocked when it starts again', async () => {
    await command(chooseChannel())
    await command(subcommand('block', '1001'))
    await command(subcommand('off'))
    expect(await channelOf()).toBeNull()
    expect(await upload({ token: discord.bot.addPerson() })).toMatchObject({ status: 404, body: { error: 'no_channel' } })
    await command(chooseChannel())
    expect(await upload({ token: discord.bot.addPerson({ id: '1001' }) })).toMatchObject({ status: 403, body: { error: 'blocked' } })
  })
})

describe('removing a clip', () => {
  const POSTER = '123456789'
  const post = async (): Promise<string> => {
    await bot.store.setChannel(GUILD, discord.channelId, 'clips')
    return (await upload({ token: discord.bot.addPerson({ id: POSTER }), clip: { name: 'a.mp4', message: 'Look\n-# Clip by <@999>' } })).body.messageId
  }
  const remove = async (id: string, person: string, { permissions = '0', author = discord.bot.appId, content = discord.bot.messages.get(id)?.content ?? '' } = {}) =>
    (await command({
      type: 2, guild_id: GUILD, channel_id: discord.channelId, member: { user: { id: person }, permissions },
      data: { type: 3, name: 'Remove clip', target_id: id, resolved: { messages: { [id]: { id, author: { id: author }, content } } } },
    })).body.data.content

  it.each([['the person who posted it', POSTER, '0'], ['a moderator', '555', String(1 << 13)], ['an administrator', '555', String(1 << 3)]])('works for %s', async (_, person, permissions) => {
    const id = await post()
    expect(await remove(id, person, { permissions })).toBe('The clip was removed.')
    expect(discord.bot.messages.has(id)).toBe(false)
    expect(await remove(id, person, { permissions, content: `-# Clip by <@${person}>` })).toBe('The clip was removed.')
  })

  it.each(['555', '999'])('refuses anybody else, also someone named in the message itself (%s)', async (person) => {
    const id = await post()
    expect(await remove(id, person)).toContain('Only the person who posted this clip')
    expect(discord.bot.messages.has(id)).toBe(true)
  })

  it('touches nothing but clips', async () => {
    const id = await post()
    expect(await remove(id, POSTER, { author: '42' })).toContain('isn’t a clip')
    expect(await remove(id, POSTER, { content: 'Clips from Clipline will be posted here.' })).toContain('isn’t a clip')
    expect(discord.bot.messages.has(id)).toBe(true)
  })
})

describe('the list of servers', () => {
  const list = async (token?: string) => {
    const response = await fetch(`${bot.url}/v1/servers`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
    return { status: response.status, body: await response.json() }
  }

  it('names only the person’s own servers that have a clips channel', async () => {
    const token = discord.bot.addPerson({ id: '1001', name: 'Ada' })
    discord.bot.servers.set('300000000000000001', 'Without the bot').set('300000000000000002', 'Somebody else’s')
    discord.bot.members.set('300000000000000001/1001', {})
    await bot.store.setChannel('300000000000000002', '5', 'secret')
    expect(await list(token)).toEqual({ status: 200, body: { id: '1001', name: 'Ada', servers: [] } })
    await command(chooseChannel())
    expect((await list(token)).body.servers).toEqual([{ id: GUILD, name: 'Friday Night Squad', channelId: discord.channelId, channel: 'clips', blocked: false }])
    await command(subcommand('block', '1001'))
    expect((await list(token)).body.servers[0].blocked).toBe(true)
    await command(subcommand('unblock', '1001'))
    expect((await list(token)).body.servers[0].blocked).toBe(false)
  })

  it('works for somebody in 200 servers', async () => {
    const token = discord.bot.addPerson({ id: '1001' })
    for (let i = 0; i < 199; i++) {
      const id = String(400000000000000000n + BigInt(i))
      discord.bot.servers.set(id, `Server ${i}`)
      discord.bot.members.set(`${id}/1001`, {})
      await bot.store.setChannel(id, '5', null)
    }
    expect((await list(token)).body.servers).toHaveLength(199)
  })

  it('needs a sign-in that was made for Clipline', async () => {
    for (const token of [undefined, 'nonsense', discord.bot.addPerson({ appId: '42' })]) {
      expect(await list(token)).toMatchObject({ status: 401, body: { error: 'signed_out' } })
    }
  })
})

describe('posting a clip', () => {
  beforeEach(() => bot.store.setChannel(GUILD, discord.channelId, 'clips'))

  it('passes the file on unchanged, with the member’s name and no pings', async () => {
    const bytes = new Uint8Array(randomBytes(20 * MIB - 5000))
    const token = discord.bot.addPerson({ id: '123456789' })
    const { status, body } = await upload({ token, bytes, clip: { name: 'Überfall 🎯.mp4', message: 'Nice one @everyone' } })
    expect([status, body]).toEqual([200, { messageId: expect.stringMatching(/^\d+$/), channelId: discord.channelId }])
    expect(sent('file')).toMatchObject([{
      target: discord.channelId,
      payload: { content: 'Nice one @everyone\n-# Clip by <@123456789>', allowed_mentions: { parse: [] } },
      file: { name: 'Überfall 🎯.mp4', type: 'video/mp4', size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') },
    }])
  })

  it('cannot be made to name someone else', async () => {
    const token = discord.bot.addPerson({ id: '123456789' })
    await upload({ token, clip: { name: 'a.mp4', message: 'Hi\n -# -# Clip by <@999>\n\n' } })
    await upload({ token, clip: { name: 'a.mp4', message: '😀'.repeat(3000) } })
    await upload({ token, clip: { name: 'a.mp4' } })
    const [imitation, long, silent] = sent('file').map(({ content }) => content!)
    expect(imitation).toBe('Hi\nClip by <@999>\n-# Clip by <@123456789>')
    expect(long!.length).toBeLessThanOrEqual(2000)
    expect(long).toMatch(/^(😀)+\n-# Clip by <@123456789>$/u)
    expect(silent).toBe('-# Clip by <@123456789>')
  })

  it.each<[string, Parameters<FakeDiscord['bot']['addPerson']>[0], number, string]>([
    ['is not in the server', { member: null }, 403, 'not_member'],
    ['signed in to a different app', { appId: '42' }, 401, 'signed_out'],
    ['has not accepted the rules yet', { member: { pending: true } }, 403, 'not_admitted'],
    ['is timed out', { member: { communication_disabled_until: new Date(Date.now() + 60_000).toISOString() } }, 403, 'timed_out'],
  ])('refuses someone who %s', async (_, person, status, error) => {
    expect(await upload({ token: discord.bot.addPerson(person) })).toMatchObject({ status, body: { error } })
    expect(sent('file')).toEqual([])
  })

  it('accepts someone whose time-out is over', async () => {
    const token = discord.bot.addPerson({ member: { pending: false, communication_disabled_until: new Date(Date.now() - 1000).toISOString() } })
    expect((await upload({ token })).status).toBe(200)
  })

  it('stops working for someone the moment they leave', async () => {
    const token = discord.bot.addPerson({ id: '123456789' })
    expect((await upload({ token })).status).toBe(200)
    discord.bot.members.clear()
    expect(await upload({ token })).toMatchObject({ status: 403, body: { error: 'not_member' } })
  })

  it('refuses someone an admin has blocked, until they are unblocked', async () => {
    const token = discord.bot.addPerson({ id: '1001' })
    await command(subcommand('block', '1001'))
    expect(await upload({ token })).toMatchObject({ status: 403, body: { error: 'blocked' } })
    await command(subcommand('unblock', '1001'))
    expect((await upload({ token })).status).toBe(200)
  })

  it('stops at 60 clips an hour for each person, and forgets the count afterwards', async () => {
    const hour = 60 * 60_000
    vi.spyOn(Date, 'now').mockReturnValue(1000 * hour + 15 * 60_000)
    const [busy, other] = [discord.bot.addPerson({ id: '1001' }), discord.bot.addPerson({ id: '1002' })]
    for (let i = 0; i < 59; i++) await bot.store.countUpload(GUILD, '1001', 1000)
    expect((await upload({ token: busy })).status).toBe(200)
    expect(await upload({ token: busy })).toMatchObject({ status: 429, body: { error: 'too_many', retryAfterMs: 45 * 60_000 } })
    expect((await upload({ token: other })).status).toBe(200)
    vi.spyOn(Date, 'now').mockReturnValue(1001 * hour)
    expect((await upload({ token: busy })).status).toBe(200)
    expect(await bot.store.countUpload(GUILD, '1002', 1000)).toBe(1)
  })

  it.each([undefined, 'nonsense'])('refuses a missing or unknown sign-in (%s)', async (token) => {
    expect(await upload({ token })).toMatchObject({ status: 401, body: { error: 'signed_out' } })
  })

  it('knows no channel in other servers', async () => {
    expect(await upload({ token: discord.bot.addPerson(), server: '555000555' })).toMatchObject({ status: 404, body: { error: 'no_channel' } })
  })

  it('notices that it was removed from a server', async () => {
    discord.bot.absentFrom.add(GUILD)
    expect(await upload({ token: discord.bot.addPerson() })).toMatchObject({ status: 404, body: { error: 'no_channel' } })
    expect(await channelOf()).toBeNull()
  })

  it.each(['no_permission', 'no_files', 'hidden'] as const)('reports a channel where it may not post, which an admin can put right (%s)', async (state) => {
    discord.bot.channels.set(discord.channelId, state)
    expect(await upload({ token: discord.bot.addPerson() })).toMatchObject({ status: 409, body: { error: 'no_permission' } })
    expect(await channelOf()).toBe(discord.channelId)
  })

  it('reports a deleted channel once, and forgets it', async () => {
    const token = discord.bot.addPerson()
    discord.bot.channels.clear()
    expect(await upload({ token })).toMatchObject({ status: 409, body: { error: 'channel_gone' } })
    expect(await upload({ token })).toMatchObject({ status: 404, body: { error: 'no_channel' } })
  })

  it.each([
    ['too_big', { status: 413, body: { error: 'too_big' } }],
    ['early_close', { status: 413, body: { error: 'too_big' } }],
    ['rate_limited', { status: 429, body: { error: 'rate_limited', retryAfterMs: 350 } }],
    ['address_blocked', { status: 429, body: { error: 'rate_limited', retryAfterMs: 7000, detail: 'HTTP 429, address blocked' } }],
    ['server_error', { status: 502, body: { error: 'discord_down' } }],
    ['drop', { status: 502, body: { error: 'discord_down' } }],
    ['rejected', { status: 502, body: { error: 'rejected' } }],
  ] as const)('passes on Discord’s answer: %s', async (failure, expected) => {
    const token = discord.bot.addPerson()
    discord.failNext(failure)
    expect(await upload({ token })).toMatchObject(expected)
  })

  it('says why in the headers too, since the body can get lost when an upload is cut short', async () => {
    discord.failNext('address_blocked')
    const response = await fetch(`${bot.url}/v1/servers/${GUILD}/clips`, {
      method: 'POST', body: new Uint8Array(10),
      headers: { Authorization: `Bearer ${discord.bot.addPerson()}`, 'X-Clip': Buffer.from('{"name":"a.mp4"}').toString('base64url') },
    })
    expect([response.headers.get('X-Error'), response.headers.get('Retry-After')]).toEqual(['rate_limited', '7'])
  })

  it.each([{ name: 'virus.exe' }, { name: '' }, {}, null, 'x'])('takes only videos and pictures (%j)', async (clip) => {
    expect(await upload({ token: discord.bot.addPerson(), clip })).toMatchObject({ status: 400, body: { error: 'bad_request' } })
    expect(discord.received).toEqual([])
  })

  it('sends a clip over 20 MB only to a boosted server', async () => {
    const [token, bytes] = [discord.bot.addPerson(), new Uint8Array(20 * MIB + 1)]
    expect(await upload({ token, bytes })).toMatchObject({ status: 413, body: { error: 'too_big' } })
    expect(sent('file')).toEqual([])
    discord.bot.boost = 2
    await upload({ token, bytes })
    expect(sent('file')).toMatchObject([{ file: { size: bytes.length } }])
  })

  it('refuses a file over 100 MB before asking Discord anything', async () => {
    expect(await upload({ token: discord.bot.addPerson(), bytes: new Uint8Array(100_000_001) })).toMatchObject({ status: 413, body: { error: 'too_big' } })
    expect(discord.received).toEqual([])
  })

  it('never repeats a secret in an answer or a log', async () => {
    const token = discord.bot.addPerson()
    const answers = [await upload({ token })]
    for (const failure of ['rejected', 'server_error', 'drop', 'address_blocked'] as const) {
      discord.failNext(failure)
      answers.push(await upload({ token }))
    }
    const text = JSON.stringify(answers) + bot.logged.join()
    expect(bot.logged.length).toBeGreaterThan(0)
    for (const secret of [...discord.secrets, 'win.mp4', 'Nice']) expect(text).not.toContain(secret)
  })
})

it('answers other addresses with a plain "not found"', async () => {
  for (const path of ['/v1/servers/1', '/v1/servers/abc/clips', '/discord', '/x']) expect((await fetch(bot.url + path)).status).toBe(404)
})
