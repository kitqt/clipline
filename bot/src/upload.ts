// Posting a clip: check who is asking, then pass the file on to Discord as it arrives. Nothing is kept.
import { asBot, failure, type Answer } from './discord'
import { Refusal, type Host } from './host'
import { signature } from './message'
import { accessToken, whoIs } from './person'

/** Cloudflare's free plan accepts up to 100 MB per request. Discord usually says no long before that. */
const MAX_BYTES = 100_000_000
/** What Discord accepts in a server without boosts. Boost level 2 raises it */
const UNBOOSTED_BYTES = 20 * 1024 * 1024
const RAISES_LIMIT = 2
const MAX_MESSAGE_CHARS = 2000
/** Per person and server. Far more than anybody clips, but it stops a program that went wrong or means harm */
const UPLOADS_PER_HOUR = 60
const HOUR_MS = 60 * 60_000

const MEDIA_TYPES: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
}

/** The file is the request's body. Its name and message travel in the X-Clip header, as base64url of JSON. */
export async function postClip(request: Request, serverId: string, host: Host): Promise<Response> {
  const bytes = Number(request.headers.get('Content-Length'))
  if (!request.body || !Number.isSafeInteger(bytes) || bytes <= 0) throw new Refusal(411, 'bad_request', 'the size of the file is missing')
  if (bytes > MAX_BYTES) throw new Refusal(413, 'too_big', `${bytes} bytes`)
  const { name, message, type } = readClip(request.headers.get('X-Clip'))

  const { id: personId } = await whoIs(accessToken(request), host)
  const { channelId, isBlocked } = await host.store.server(serverId, personId)
  if (!channelId) throw new Refusal(404, 'no_channel')
  if (isBlocked) throw new Refusal(403, 'blocked')
  await checkMember(serverId, personId, host)
  // Asked first, because Discord may hang up in the middle of an upload that is too big, without saying why.
  if (bytes > UNBOOSTED_BYTES) {
    const server = await asBot(host, `/guilds/${serverId}`)
    if (server.ok && Number(server.body.premium_tier) < RAISES_LIMIT) throw new Refusal(413, 'too_big', 'the server is not boosted')
  }
  const hour = Math.floor(Date.now() / HOUR_MS)
  if ((await host.store.countUpload(serverId, personId, hour)) > UPLOADS_PER_HOUR) {
    throw new Refusal(429, 'too_many', '', (hour + 1) * HOUR_MS - Date.now())
  }

  const form = multipart({ content: withName(message, personId), allowed_mentions: { parse: [] } }, name, type)
  const { readable, writable } = host.fixedLength(form.head.length + bytes + form.tail.length)
  const sending = sendAll(writable, form.head, request.body, form.tail)
  // Discord may answer early and stop reading. Its answer is what counts then.
  sending.catch(() => undefined)
  const answer = await asBot(host, `/channels/${channelId}/messages`, { method: 'POST', body: readable, type: form.type })
  if (!answer.ok) {
    const refusal = uploadFailure(answer)
    // Nobody else needs to try until an admin chooses a channel again.
    if (refusal.code === 'channel_gone') await host.store.removeChannel(serverId)
    throw refusal
  }
  return Response.json({ messageId: answer.body.id ?? null, channelId })
}

/** The runtime itself moves the file along, which costs almost no computing time. */
async function sendAll(to: WritableStream<Uint8Array>, head: Uint8Array, file: ReadableStream<Uint8Array>, tail: Uint8Array): Promise<void> {
  const start = to.getWriter()
  await start.write(head)
  start.releaseLock()
  await file.pipeTo(to, { preventClose: true })
  const end = to.getWriter()
  await end.write(tail)
  await end.close()
}

/* ---------- May they post here ---------- */

const [UNKNOWN_SERVER, UNKNOWN_MEMBER, UNKNOWN_USER] = [10004, 10007, 10013]

async function checkMember(serverId: string, personId: string, host: Host): Promise<void> {
  const answer = await asBot(host, `/guilds/${serverId}/members/${personId}`)
  if (answer.code === UNKNOWN_MEMBER || answer.code === UNKNOWN_USER) throw new Refusal(403, 'not_member')
  // Any other "not found" or "no access" means that the bot itself was removed from the server.
  if (answer.code === UNKNOWN_SERVER) await host.store.removeChannel(serverId)
  if ((answer.status === 404 || answer.status === 403) && !answer.addressBlocked) throw new Refusal(404, 'no_channel')
  if (!answer.ok) throw failure(answer)
  if (answer.body.pending === true) throw new Refusal(403, 'not_admitted')
  if (Date.parse(String(answer.body.communication_disabled_until)) > Date.now()) throw new Refusal(403, 'timed_out')
}

const [UNKNOWN_CHANNEL, TOO_LARGE] = [10003, 40005]

function uploadFailure(answer: Answer): Refusal {
  const detail = `HTTP ${answer.status}, code ${answer.code}`
  if (answer.status === 413 || answer.code === TOO_LARGE) return new Refusal(413, 'too_big', detail)
  if (answer.code === UNKNOWN_CHANNEL) return new Refusal(409, 'channel_gone', detail)
  if (answer.status === 403 && !answer.addressBlocked) return new Refusal(409, 'no_permission', detail)
  return failure(answer)
}

/* ---------- The message ---------- */

function readClip(header: string | null): { name: string; message: string; type: string } {
  let clip: { name?: unknown; message?: unknown } | null = null
  try {
    const bytes = Uint8Array.from(atob((header ?? '').replaceAll('-', '+').replaceAll('_', '/')), (character) => character.charCodeAt(0))
    clip = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    // Answered below
  }
  const name = typeof clip?.name === 'string' ? safeFileName(clip.name) : ''
  const type = MEDIA_TYPES[name.split('.').at(-1)!.toLowerCase()]
  if (!type) throw new Refusal(400, 'bad_request', 'not a clip')
  return { name, type, message: typeof clip?.message === 'string' ? clip.message : '' }
}

/** Quotes, slashes and control characters would break out of the header. */
const safeFileName = (name: string): string => name.replace(/[\p{Cc}\p{Cs}\u2028\u2029"\\/]/gu, '_').trim().slice(-200)

/** The last line always says who posted. The person's own words cannot imitate it. */
function withName(message: string, personId: string): string {
  const signed = signature(personId)
  const words = message.replace(/^(?:[^\S\n]*-#)+[^\S\n]*/gm, '').slice(0, MAX_MESSAGE_CHARS - signed.length - 1).replace(/\p{Cs}/gu, '').trim()
  return words ? `${words}\n${signed}` : signed
}

function multipart(payload: unknown, name: string, type: string): { type: string; head: Uint8Array; tail: Uint8Array } {
  const boundary = `----Clipline${crypto.randomUUID().replaceAll('-', '')}`
  const encode = (text: string): Uint8Array => new TextEncoder().encode(text)
  return {
    type: `multipart/form-data; boundary=${boundary}`,
    head: encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="payload_json"\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(payload)}\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="files[0]"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`,
    ),
    tail: encode(`\r\n--${boundary}--\r\n`),
  }
}
