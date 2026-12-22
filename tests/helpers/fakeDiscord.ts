// A stand-in for Discord on 127.0.0.1, for tests that need sign-in or uploads without the real thing.
//
//   const discord = await startFakeDiscord({ limitBytes: 1_000_000 })   // default limit: 20 MiB, as on Discord
//   const token = discord.bot.addPerson({ name: 'Robin' })               // signs someone in who is in the server GUILD
//   discord.received.at(-1)                                              // { kind: 'message', content: 'hello', status: 200, ... }
//   discord.failNext('rate_limited')                                     // the next message or file is answered with 429
//   discord.failNext('server_error', 'token')                            // the next sign-in exchange fails instead
//   await discord.close()
//
// Signing in as an app does: pass apiBase and authorizeUrl to createDiscordService, with an openExternal that plays the
// browser: openExternal: async (url) => void (await fetch(url))
// The authorize page approves at once and redirects back; failNext('denied') makes it decline. The token exchange
// checks the PKCE proof, redirect address and form encoding, and refuses anything that sends a client secret.
//
// `discord.bot` is the bot's side: its token, servers, channels and members. command() makes the signed request that Discord
// sends when somebody types a command. See botService.ts for running the bot itself.
//
// `received` lists every API request in order, including failed ones (see `status`; 0 = the connection was dropped).
// Files are measured and hashed as they stream in, never kept, so large ones are fine.
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export type Failure =
  | 'too_big' // reads everything, then 413 with code 40005
  | 'early_close' // 413 straight away, then closes the connection without reading the upload
  | 'drop' // closes the connection part-way without an answer
  | 'hang' // never answers
  | 'rate_limited' // 429, retry after 0.35 s
  | 'server_error' // 500
  | 'rejected' // 400
  | 'address_blocked' // 429 with plain text, which addresses shared by many programs sometimes get
  | 'denied' // the person presses Cancel on the authorize page

export type RequestKind = 'token' | 'revoke' | 'message' | 'file' | 'delete' | 'bot'

export interface Received {
  kind: RequestKind
  status: number
  content: string | null
  /** The JSON part of a message or upload */
  payload: Record<string, unknown> | null
  file: { name: string; type: string; size: number; sha256: string } | null
  /** Fields of a token or revoke request */
  form: Record<string, string> | null
  headers: IncomingMessage['headers']
  /** The channel the bot posted in, or the address of its other requests; the id of a webhook that was deleted */
  target?: string
}

export interface FakeBot {
  appId: string
  token: string
  /** What the commands look like that the bot registered last */
  commands: unknown[] | null
  /** Every server, by id, with its name. One exists from the start: GUILD */
  servers: Map<string, string>
  /** Servers the bot is not in (any more) */
  absentFrom: Set<string>
  /** Boost level of every server */
  boost: number
  /** Who is in which server, as `server/person`, with the member's other fields */
  members: Map<string, Record<string, unknown>>
  /** Channels, and what stops the bot there. One that is missing here has been deleted */
  channels: Map<string, 'ok' | 'hidden' | 'no_permission' | 'no_files'>
  /** What is in the channels now, by message id */
  messages: Map<string, { channelId: string; content: string | null }>
  /** Signs someone in and returns their access token. They are in GUILD unless `member` is null */
  addPerson(options?: { id?: string; name?: string; appId?: string; member?: Record<string, unknown> | null }): string
  /** The headers and body of a command, signed as Discord does */
  command(body: unknown, options?: { forged?: boolean }): { method: 'POST'; headers: Record<string, string>; body: string }
}
export interface FakeDiscord {
  apiBase: string
  authorizeUrl: string
  /** What a version before 0.4.0 kept after connecting a channel: a webhook */
  hook: { id: string; token: string; guildId: string; channelId: string }
  /** A channel in GUILD that the bot can post in */
  channelId: string
  received: Received[]
  bot: FakeBot
  /** Who signs in next in the browser. Always the same person until it is changed. In GUILD unless `member` is null */
  person: { id: string; name: string; member: Record<string, unknown> | null }
  /** Access tokens stop working, as after 7 days; signing in can still be renewed */
  expireSignIns(): void
  /** Nothing that was signed in works any more, as when somebody removes the app in their Discord settings */
  endSignIns(): void
  /** Webhooks that exist right now, by id */
  webhooks: Map<string, string>
  /** Every secret handed out so far, for checking that none is ever logged */
  secrets: string[]
  /** `where` defaults to the next message or file. 'denied' always applies to the next authorize page */
  failNext(kind: Failure, where?: 'token' | 'post' | 'delete'): void
  close(): Promise<void>
}

export const GUILD = '290926792226357250'
const BOT_ROLE = '290926792226357299'
const [SEND_MESSAGES, ATTACH_FILES] = [1 << 11, 1 << 15]
/** View channels, send messages. The bot's own role adds attaching files, as chosen when it is added to a server */
const [EVERYONE_MAY, BOT_MAY] = [String((1 << 10) | SEND_MESSAGES), String((1 << 10) | SEND_MESSAGES | ATTACH_FILES)]

export async function startFakeDiscord(options: { limitBytes?: number; appId?: string } = {}): Promise<FakeDiscord> {
  const limitBytes = options.limitBytes ?? 20 * 1024 * 1024
  const failures: Record<'token' | 'post' | 'delete' | 'authorize', Failure[]> = { token: [], post: [], delete: [], authorize: [] }
  const codes = new Map<string, { challenge: string; redirectUri: string; clientId: string }>()
  const signIns: { id: string; name: string; appId: string; access: string | null; refresh: string }[] = []
  let lastId = 347114750880120000n
  const newId = (): string => String(++lastId)

  const secret = (): string => {
    const value = randomBytes(51).toString('base64url')
    fake.secrets.push(value)
    return value
  }

  const signInAs = (person: { id: string; name: string; appId: string }) => {
    const entry = { ...person, access: secret() as string | null, refresh: secret() }
    signIns.push(entry)
    return entry
  }

  const server = createServer()
  // With an 'Expect: 100-continue' header Node leaves the go-ahead to this listener.
  server.on('checkContinue', (request, response) => void handle(request, response, true).catch(() => request.destroy()))
  server.on('request', (request, response) => void handle(request, response, false).catch(() => request.destroy()))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  const fake: FakeDiscord = {
    apiBase: `${origin}/api/v10`,
    authorizeUrl: `${origin}/oauth2/authorize`,
    hook: { id: '', token: '', guildId: '', channelId: '' },
    channelId: '345626669224982402',
    received: [],
    bot: undefined as unknown as FakeBot,
    person: { id: '200000000000000001', name: 'Robin', member: {} },
    expireSignIns: () => signIns.forEach((entry) => (entry.access = null)),
    endSignIns: () => void (signIns.length = 0),
    webhooks: new Map(),
    secrets: [],
    failNext: (kind, where = 'post') => void failures[kind === 'denied' ? 'authorize' : where].push(kind),
    close: async () => {
      const closed = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await closed
    },
  }
  fake.hook = { id: newId(), token: secret(), guildId: GUILD, channelId: fake.channelId }
  fake.webhooks.set(fake.hook.id, fake.hook.token)

  const keys = generateKeyPairSync('ed25519')
  const bot: FakeBot = (fake.bot = {
    appId: options.appId ?? '1584981018828480645',
    token: secret(),
    commands: null,
    servers: new Map([[GUILD, 'Friday Night Squad']]),
    absentFrom: new Set(),
    boost: 0,
    members: new Map(),
    channels: new Map([[fake.channelId, 'ok']]),
    messages: new Map(),
    addPerson({ id = newId(), name = 'Robin', appId = bot.appId, member = {} } = {}) {
      if (member) bot.members.set(`${GUILD}/${id}`, member)
      return signInAs({ id, name, appId }).access!
    },
    command(body, { forged = false } = {}) {
      const text = JSON.stringify(body)
      const timestamp = String(Math.floor(Date.now() / 1000))
      const signature = sign(null, Buffer.from(timestamp + text), forged ? generateKeyPairSync('ed25519').privateKey : keys.privateKey)
      return {
        method: 'POST', body: text,
        headers: { 'Content-Type': 'application/json', 'X-Signature-Ed25519': signature.toString('hex'), 'X-Signature-Timestamp': timestamp },
      }
    },
  })

  async function handle(request: IncomingMessage, response: ServerResponse, asked: boolean): Promise<void> {
    const url = new URL(request.url ?? '/', origin)
    const route = `${request.method} ${url.pathname}`
    if (route === 'GET /oauth2/authorize') return authorize(url.searchParams, response)
    if (route === 'POST /api/v10/oauth2/token') return token(request, response)
    if (route === 'POST /api/v10/oauth2/token/revoke') return revoke(request, response)
    const [, id, webhookToken] = /^\/api\/v10\/webhooks\/([^/]+)\/([^/]+)$/.exec(url.pathname) ?? []
    if (id && webhookToken && request.method === 'DELETE') return deleteWebhook(request, response, id, decodeURIComponent(webhookToken))
    if (request.headers.authorization) return asBot(request, response, url.pathname.replace('/api/v10', ''), asked)
    reply(response, 404, { code: 0, message: '404: Not Found' })
  }

  const record = (kind: RequestKind, request: IncomingMessage, more: Partial<Received> = {}): Received => {
    const entry: Received = {
      kind, status: 0, content: null, payload: null, file: null, form: null, headers: request.headers, ...more,
    }
    fake.received.push(entry)
    return entry
  }

  /* ---------- Sign-in ---------- */

  function authorize(query: URLSearchParams, response: ServerResponse): void {
    const redirect = URL.parse(query.get('redirect_uri') ?? '')
    const challenge = query.get('code_challenge') ?? ''
    const valid =
      redirect?.hostname === '127.0.0.1' && query.get('response_type') === 'code' && query.get('scope') === 'identify guilds' &&
      query.get('code_challenge_method') === 'S256' && /^[\w-]{43}$/.test(challenge) && !!query.get('client_id') && !!query.get('state')
    if (!redirect || !valid) return reply(response, 400, { message: 'Invalid authorize request' })

    if (failures.authorize.shift()) {
      redirect.searchParams.set('error', 'access_denied')
      redirect.searchParams.set('error_description', 'The resource owner or authorization server denied the request')
    } else {
      const code = secret()
      codes.set(code, { challenge, redirectUri: query.get('redirect_uri')!, clientId: query.get('client_id')! })
      redirect.searchParams.set('code', code)
    }
    redirect.searchParams.set('state', query.get('state')!)
    redirect.searchParams.set('iss', 'https://discord.com')
    response.writeHead(302, { Location: redirect.toString() }).end()
  }

  async function token(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const form = await readForm(request)
    const entry = record('token', request, { form })
    if (fail(failures.token.shift(), entry, request, response)) return
    const tokens = ({ access, refresh }: (typeof signIns)[number]) =>
      answer(entry, response, 200, { token_type: 'Bearer', access_token: access, refresh_token: refresh, scope: 'guilds identify', expires_in: 604800 })
    if (form.grant_type === 'refresh_token') {
      const known = signIns.find(({ refresh, appId }) => refresh === form.refresh_token && appId === form.client_id)
      if (!known || 'client_secret' in form) return answer(entry, response, 400, { error: 'invalid_grant', error_description: `Invalid "refresh_token": ${form.refresh_token}` })
      // Both are replaced every time, so the old ones are worth nothing afterwards.
      return tokens(Object.assign(known, { access: secret(), refresh: secret() }))
    }
    const code = codes.get(form.code ?? '')
    codes.delete(form.code ?? '') // each code works once
    const proof = createHash('sha256').update(form.code_verifier ?? '').digest('base64url')
    const problem =
      request.headers['content-type'] !== 'application/x-www-form-urlencoded' ? 'invalid_request'
      : 'client_secret' in form || request.headers.authorization || form.client_id !== code?.clientId ? 'invalid_client'
      : form.grant_type !== 'authorization_code' ? 'unsupported_grant_type'
      : proof !== code?.challenge || form.redirect_uri !== code.redirectUri ? 'invalid_grant'
      : null
    if (problem) return answer(entry, response, 400, { error: problem, error_description: `Invalid "code": ${form.code}` })

    const { id, name, member } = fake.person
    if (member) bot.members.set(`${GUILD}/${id}`, member)
    tokens(signInAs({ id, name, appId: form.client_id! }))
  }

  async function revoke(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const form = await readForm(request)
    // Either half ends the whole sign-in.
    const index = signIns.findIndex(({ access, refresh }) => form.token && [access, refresh].includes(form.token))
    if (index >= 0) signIns.splice(index, 1)
    answer(record('revoke', request, { form }), response, 200, {})
  }

  function deleteWebhook(request: IncomingMessage, response: ServerResponse, id: string, webhookToken: string): void {
    const entry = record('delete', request, { target: id })
    if (fail(failures.delete.shift(), entry, request, response)) return
    if (fake.webhooks.get(id) !== webhookToken) return answer(entry, response, 404, { code: 10015, message: 'Unknown Webhook' })
    fake.webhooks.delete(id)
    answer(entry, response, 204)
  }

  /* ---------- The bot ---------- */

  async function asBot(request: IncomingMessage, response: ServerResponse, path: string, asked: boolean): Promise<void> {
    if (asked) response.writeContinue()
    const [, channelId] = (request.method === 'POST' && /^\/channels\/(\d+)\/messages$/.exec(path)) || []
    const isFile = /^multipart\/form-data/.test(request.headers['content-type'] ?? '')
    const kind = !channelId ? 'bot' : isFile ? 'file' : 'message'
    const failure = failures.post[0] && kind !== 'bot' ? failures.post.shift() : undefined
    const entry = record(kind, request, { target: channelId ?? path })
    if (failure === 'early_close') {
      answer(entry, response, 413, TOO_BIG)
      response.once('finish', () => request.socket.destroy())
      return
    }
    if (isFile) Object.assign(entry, await readUpload(request))
    else {
      const text = (await readAll(request)).toString('utf8')
      entry.payload = text ? JSON.parse(text) : null
    }
    entry.content = typeof entry.payload?.content === 'string' ? entry.payload.content : null
    if (failure === 'address_blocked') {
      entry.status = 429
      return void response.writeHead(429, { 'Content-Type': 'text/plain', 'Retry-After': '7' }).end('error code: 1015')
    }
    if (fail(failure, entry, request, response)) return

    const [scheme, token = ''] = (request.headers.authorization ?? '').split(' ')
    const person = scheme === 'Bearer' ? signIns.find(({ access }) => access === token) : undefined
    if (person && path === '/oauth2/@me') {
      const { id, name, appId } = person
      return answer(entry, response, 200, { application: { id: appId }, scopes: ['identify', 'guilds'], user: { id, username: name.toLowerCase(), global_name: name } })
    }
    if (person && path === '/users/@me/guilds') {
      const own = [...bot.servers].filter(([id]) => bot.members.has(`${id}/${person.id}`))
      return answer(entry, response, 200, own.map(([id, name]) => ({ id, name, icon: null, owner: false, permissions: '0', features: [] })))
    }
    if (scheme !== 'Bot' || token !== bot.token) return answer(entry, response, 401, { code: 0, message: '401: Unauthorized' })
    if (path === '/applications/@me') {
      const raw = keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)
      return answer(entry, response, 200, { id: bot.appId, verify_key: raw.toString('hex') })
    }
    if (path === `/applications/${bot.appId}/commands` && request.method === 'PUT') {
      bot.commands = entry.payload as unknown as unknown[]
      return answer(entry, response, 200, bot.commands)
    }
    const [, serverId, what, personId] = /^\/guilds\/(\d+)(?:\/(members|roles)(?:\/(\d+))?)?$/.exec(path) ?? []
    if (serverId) {
      if (!bot.servers.has(serverId) || bot.absentFrom.has(serverId)) return answer(entry, response, 404, { code: 10004, message: 'Unknown Guild' })
      if (!what) return answer(entry, response, 200, { id: serverId, name: bot.servers.get(serverId), premium_tier: bot.boost })
      if (what === 'roles') return answer(entry, response, 200, [{ id: serverId, permissions: EVERYONE_MAY }, { id: BOT_ROLE, permissions: BOT_MAY }])
      const found = personId === bot.appId ? { roles: [BOT_ROLE] } : bot.members.get(`${serverId}/${personId}`)
      return found ? answer(entry, response, 200, { user: { id: personId }, ...found }) : answer(entry, response, 404, { code: 10007, message: 'Unknown Member' })
    }
    const [, place = channelId, messageId] = /^\/channels\/(\d+)(?:\/messages\/(\d+))?$/.exec(path) ?? []
    if (!place) return answer(entry, response, 404, { code: 0, message: '404: Not Found' })
    const channel = bot.channels.get(place)
    if (!channel) return answer(entry, response, 404, { code: 10003, message: 'Unknown Channel' })
    if (channel === 'hidden') return answer(entry, response, 403, { code: 50001, message: 'Missing Access' })
    if (request.method === 'GET') {
      const deny = { ok: 0, no_permission: SEND_MESSAGES, no_files: ATTACH_FILES }[channel]
      return answer(entry, response, 200, { id: place, permission_overwrites: [{ id: GUILD, type: 0, allow: '0', deny: String(deny) }] })
    }
    if (messageId) {
      const existed = request.method === 'DELETE' && bot.messages.delete(messageId)
      return existed ? answer(entry, response, 204) : answer(entry, response, 404, { code: 10008, message: 'Unknown Message' })
    }
    if (channel === 'no_permission' || (channel === 'no_files' && entry.file)) return answer(entry, response, 403, { code: 50013, message: 'Missing Permissions' })
    if (entry.file && entry.file.size > limitBytes) return answer(entry, response, 413, TOO_BIG)
    const id = newId()
    bot.messages.set(id, { channelId: place, content: entry.content })
    answer(entry, response, 200, { id, channel_id: place, content: entry.content })
  }

  return fake
}

/* ---------- Answers ---------- */

const TOO_BIG = { code: 40005, message: 'Request entity too large' }

/** Applies the failures that come after the whole request was read. True when the request has been dealt with. */
function fail(failure: Failure | undefined, entry: Received, request: IncomingMessage, response: ServerResponse): boolean {
  switch (failure) {
    case 'too_big':
      answer(entry, response, 413, TOO_BIG)
      return true
    case 'rate_limited':
      answer(entry, response, 429, { message: 'You are being rate limited.', retry_after: 0.35, global: false }, { 'Retry-After': '1' })
      return true
    case 'server_error':
      answer(entry, response, 500, { message: 'Internal Server Error', code: 0 })
      return true
    case 'rejected':
      // Repeats the address, as a careless server might, to prove that callers hide it.
      answer(entry, response, 400, { code: 50035, message: `Invalid Form Body at ${request.url}` })
      return true
    case 'drop':
      request.socket.destroy()
      return true
    case 'hang':
      return true
    default:
      return false
  }
}

function answer(entry: Received, response: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}): void {
  entry.status = status
  reply(response, status, body, headers)
}

function reply(response: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}): void {
  response.writeHead(status, { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers })
  response.end(body === undefined ? undefined : JSON.stringify(body))
}

/* ---------- Reading requests ---------- */

async function readAll(request: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = []
  for await (const part of request) parts.push(part as Buffer)
  return Buffer.concat(parts)
}

const readForm = async (request: IncomingMessage): Promise<Record<string, string>> =>
  Object.fromEntries(new URLSearchParams((await readAll(request)).toString('utf8')))

/** Expects payload_json followed by files[0], and throws unless the framing is exactly right. */
async function readUpload(request: IncomingMessage): Promise<Pick<Received, 'payload' | 'file'>> {
  const boundary = /boundary=(\S+)/.exec(request.headers['content-type'] ?? '')?.[1]
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)
  const hash = createHash('sha256')
  let head = Buffer.alloc(0)
  let parts: RegExpExecArray | null = null
  let held = Buffer.alloc(0) // the last few bytes, which may turn out to be the closing boundary
  let size = 0
  for await (const chunk of request) {
    let data = chunk as Buffer
    if (!parts) {
      head = Buffer.concat([head, data])
      const start = head.indexOf('name="files[0]"')
      const end = start < 0 ? -1 : head.indexOf('\r\n\r\n', start)
      if (end < 0) continue
      parts = PARTS.exec(head.subarray(0, end + 4).toString('utf8'))
      if (!parts || parts[1] !== boundary || parts[3] !== boundary) throw new Error('Malformed upload')
      data = head.subarray(end + 4)
    }
    held = Buffer.concat([held, data])
    const ready = Math.max(0, held.length - tail.length)
    hash.update(held.subarray(0, ready))
    size += ready
    held = held.subarray(ready)
  }
  if (!parts || !held.equals(tail)) throw new Error('Malformed upload')
  return { payload: JSON.parse(parts[2]!), file: { name: parts[4]!, type: parts[5]!, size, sha256: hash.digest('hex') } }
}

const PARTS = new RegExp(
  [
    '^--(\\S+)', 'Content-Disposition: form-data; name="payload_json"', 'Content-Type: application/json', '', '(.*)',
    '--(\\S+)', 'Content-Disposition: form-data; name="files\\[0\\]"; filename="([^"\\r\\n]*)"', 'Content-Type: (\\S+)', '', '$',
  ].join('\\r\\n'),
)
