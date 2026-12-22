// The commands people type in Discord. Discord delivers each one as a signed web request and waits 3 seconds for the answer.
import { asBot, failure } from './discord'
import { Refusal, type Host } from './host'
import { signedBy } from './message'
import { missingPermissions } from './permissions'

const MANAGE_SERVER = String(1 << 5)
const [ADMINISTRATOR, MANAGE_MESSAGES] = [1n << 3n, 1n << 13n]
const [IN_SERVERS, ONLY_FOR_YOU] = [0, 64]
const [ON_MESSAGES, SUBCOMMAND, PERSON, CHANNEL] = [3, 1, 6, 7]
const [TEXT, ANNOUNCEMENT] = [0, 5]
const [PING, COMMAND] = [1, 2]
const [PONG, MESSAGE] = [1, 4]
const HELLO_WITHIN_MS = 1500
const RETRY_SETUP_MS = 30_000

const COMMANDS = [
  {
    name: 'clipline',
    description: 'Set up Clipline in this server',
    default_member_permissions: MANAGE_SERVER,
    contexts: [IN_SERVERS],
    integration_types: [IN_SERVERS],
    options: [
      {
        type: SUBCOMMAND, name: 'channel', description: 'Choose where clips are posted',
        options: [{ type: CHANNEL, name: 'channel', description: 'The clips channel', required: true, channel_types: [TEXT, ANNOUNCEMENT] }],
      },
      { type: SUBCOMMAND, name: 'status', description: 'See where clips are posted' },
      { type: SUBCOMMAND, name: 'off', description: 'Stop posting clips in this server' },
      {
        type: SUBCOMMAND, name: 'block', description: 'Stop someone from uploading clips here',
        options: [{ type: PERSON, name: 'member', description: 'Who to block', required: true }],
      },
      {
        type: SUBCOMMAND, name: 'unblock', description: 'Let someone upload clips here again',
        options: [{ type: PERSON, name: 'member', description: 'Who to unblock', required: true }],
      },
    ],
  },
  // For everybody: whether they may remove a particular clip is decided when they try.
  { type: ON_MESSAGES, name: 'Remove clip', contexts: [IN_SERVERS], integration_types: [IN_SERVERS] },
]

/* ---------- Getting the bot ready ---------- */

/** Learns Discord's public key and registers the commands. Does nothing once both are done for this set of commands. */
export async function prepare(host: Host): Promise<string> {
  const wanted = JSON.stringify(COMMANDS)
  const [key, registered] = await Promise.all([host.store.fact('public key'), host.store.fact('commands')])
  if (key && registered === wanted) return key

  // Anyone can call the service, so its own requests to Discord are spaced out while something is wrong.
  const tried = Number(await host.store.fact('setup tried at'))
  if (Date.now() - tried < RETRY_SETUP_MS) throw new Refusal(503, 'not_ready', 'tried a moment ago')
  await host.store.setFact('setup tried at', String(Date.now()))

  if (!host.botToken) throw new Refusal(503, 'not_ready', 'the bot token is missing')
  const app = await asBot(host, '/applications/@me')
  if (app.status === 401) throw new Refusal(503, 'not_ready', 'Discord does not know this bot token')
  if (!app.ok) throw failure(app)
  if (app.body.id !== host.appId) throw new Refusal(503, 'not_ready', 'the bot token belongs to another application')
  const publicKey = String(app.body.verify_key)

  const commands = await asBot(host, `/applications/${host.appId}/commands`, { method: 'PUT', json: COMMANDS })
  if (!commands.ok) throw failure(commands)
  await host.store.setFact('public key', publicKey)
  await host.store.setFact('commands', wanted)
  return publicKey
}

/* ---------- Answering a command ---------- */

interface Interaction {
  type?: number
  guild_id?: string
  channel_id?: string
  member?: { user?: { id?: string }; permissions?: string }
  data?: {
    name?: string
    options?: { name?: string; options?: { value?: unknown }[] }[]
    target_id?: string
    resolved?: { channels?: Record<string, { name?: string }>; messages?: Record<string, { author?: { id?: string }; content?: string }> }
  }
}

export async function answerCommand(request: Request, host: Host): Promise<Response> {
  const text = await request.text()
  const key = (await host.store.fact('public key')) ?? (await prepare(host))
  if (!(await isSigned(request.headers, text, key))) return new Response('Wrong signature', { status: 401 })

  const interaction = JSON.parse(text) as Interaction
  if (interaction.type === PING) return Response.json({ type: PONG })
  if (interaction.type !== COMMAND) return new Response(null, { status: 400 })
  return Response.json({ type: MESSAGE, data: { content: await run(interaction, host), flags: ONLY_FOR_YOU, allowed_mentions: { parse: [] } } })
}

async function run(interaction: Interaction, host: Host): Promise<string> {
  const { guild_id: serverId, data } = interaction
  if (!serverId) return 'This only works in a server.'
  if (data?.name === 'Remove clip') return removeClip(interaction, host)
  const command = data?.options?.[0]
  const choice = command?.options?.[0]?.value
  const { store } = host
  switch (command?.name) {
    case 'channel':
      return chooseChannel(serverId, String(choice), data?.resolved?.channels?.[String(choice)]?.name ?? null, host)
    case 'status': {
      const { channelId, blocked } = await store.server(serverId, '')
      const people = blocked === 0 ? '' : blocked === 1 ? ' One person is blocked from uploading.' : ` ${blocked} people are blocked from uploading.`
      return (channelId ? `Clips are posted in <#${channelId}>.` : 'No clips channel is chosen. Use `/clipline channel` to choose one.') + people
    }
    case 'off':
      await store.removeChannel(serverId)
      return 'Clips are no longer posted in this server. Clips that are already here stay. Use `/clipline channel` to start again.'
    case 'block':
      await store.block(serverId, String(choice))
      return `<@${choice}> can no longer upload clips to this server. Clips they already posted stay.`
    case 'unblock':
      await store.unblock(serverId, String(choice))
      return `<@${choice}> can upload clips to this server again.`
    default:
      return 'Clipline doesn’t know this command.'
  }
}

async function chooseChannel(serverId: string, channelId: string, name: string | null, host: Host): Promise<string> {
  const refused = (missing: string[]): string =>
    `Clipline can’t post clips in <#${channelId}> yet. In that channel’s permissions, allow Clipline: **${missing.join('**, **')}**. Then use this command again.`
  try {
    const missing = await missingPermissions(serverId, channelId, host)
    if (missing?.length) return refused(missing)
    // Saying hello proves that it really works.
    const hello = await asBot(host, `/channels/${channelId}/messages`, {
      method: 'POST', withinMs: HELLO_WITHIN_MS,
      json: {
        content: 'Clips from Clipline will be posted here. Everyone in this server can post theirs: open Clipline and sign in with Discord.',
        allowed_mentions: { parse: [] },
      },
    })
    if (hello.status === 403 && !hello.addressBlocked) return refused(['View Channel', 'Send Messages', 'Attach Files'])
    if (!hello.ok) throw failure(hello)
  } catch (error) {
    host.log('hello not posted', { reason: error instanceof Refusal ? error.code : 'unknown' })
    return NO_ANSWER
  }
  await host.store.setChannel(serverId, channelId, name)
  return `Done. Clips will be posted in <#${channelId}>.`
}

const UNKNOWN_MESSAGE = 10008

/** The message belongs to the bot, so without this the person who posted a clip could not take it back. */
async function removeClip({ channel_id: channelId, member, data }: Interaction, host: Host): Promise<string> {
  const id = data?.target_id ?? ''
  const message = data?.resolved?.messages?.[id]
  const poster = message?.author?.id === host.appId ? signedBy(message.content ?? '') : null
  if (!poster) return 'This isn’t a clip from Clipline.'
  const isModerator = (BigInt(member?.permissions ?? 0) & (ADMINISTRATOR | MANAGE_MESSAGES)) !== 0n
  if (member?.user?.id !== poster && !isModerator) return 'Only the person who posted this clip, or a moderator, can remove it.'
  const answer = await asBot(host, `/channels/${channelId}/messages/${id}`, { method: 'DELETE', withinMs: HELLO_WITHIN_MS }).catch(() => null)
  return answer?.ok || answer?.code === UNKNOWN_MESSAGE ? 'The clip was removed.' : NO_ANSWER
}

const NO_ANSWER = 'Discord didn’t answer in time, so nothing was changed. Try again in a minute.'

/* ---------- Signature ---------- */

async function isSigned(headers: Headers, text: string, publicKey: string): Promise<boolean> {
  const signature = fromHex(headers.get('X-Signature-Ed25519') ?? '')
  const timestamp = headers.get('X-Signature-Timestamp')
  if (signature?.length !== 64 || !timestamp) return false
  const key = await crypto.subtle.importKey('raw', fromHex(publicKey)!, 'Ed25519', false, ['verify'])
  return crypto.subtle.verify('Ed25519', key, signature, new TextEncoder().encode(timestamp + text))
}

function fromHex(text: string): Uint8Array<ArrayBuffer> | null {
  return /^(?:[0-9a-f]{2})+$/i.test(text) ? Uint8Array.from(text.match(/../g)!, (pair) => parseInt(pair, 16)) : null
}
