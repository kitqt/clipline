// Talks to Clipline's bot service (bot/): which servers take clips from this person, and posting a clip there.
import { open, type FileHandle } from 'node:fs/promises'
import { BOT_SERVICE } from '@shared/constants'
import type { DiscordServer } from '@shared/types'
import type { BotClient, SendResult, ServersResult } from '../contracts'
import { abortError, errorCode, isAbort, parseObject, send, SMALL_IDLE_MS, type Answer } from './http'

/**
 * Small enough for the system to take each piece whole. The rest of a larger one can run into a connection that was closed
 * after a refusal, and that error then hides the refusal, which has arrived but was not read yet.
 */
const CHUNK_BYTES = 16 * 1024
const UPLOAD_IDLE_MS = 60_000
const DEFAULT_RETRY_MS = 5000

type Refused = Extract<SendResult, { ok: false }>
type Reason = Refused['reason']

/** What the refusals of the service mean here. See RefusalCode in bot/src/host.ts */
const REASONS: Record<string, Reason> = {
  signed_out: 'revoked',
  no_channel: 'no_channel', channel_gone: 'no_channel', no_permission: 'no_channel',
  not_member: 'not_allowed', not_admitted: 'not_allowed', timed_out: 'not_allowed', blocked: 'not_allowed',
  too_big: 'too_big',
  rate_limited: 'rate_limited', too_many: 'rate_limited',
  discord_down: 'offline', not_ready: 'offline', failed: 'offline',
  rejected: 'rejected', bad_request: 'rejected',
}

export function createBotClient(options: { address?: string; idleTimeoutMs?: number } = {}): BotClient {
  const { address = BOT_SERVICE, idleTimeoutMs: uploadIdleMs = UPLOAD_IDLE_MS } = options
  const smallIdleMs = Math.min(uploadIdleMs, SMALL_IDLE_MS)

  return {
    async servers(token) {
      try {
        return readServers(await send('GET', `${address}/v1/servers`, { headers: signedIn(token), idleMs: smallIdleMs }))
      } catch (error) {
        return noAnswer(error)
      }
    },

    async sendClip(token, serverId, file, { signal, onProgress }) {
      if (signal.aborted) throw abortError()
      let handle: FileHandle
      try {
        handle = await open(file.path)
      } catch (error) {
        return { ok: false, reason: 'rejected', detail: `The file could not be opened (${errorCode(error)})` }
      }
      try {
        const { size } = await handle.stat().catch(unreadable)
        if (size === 0) return { ok: false, reason: 'rejected', detail: 'The file is empty' }
        const clip = Buffer.from(JSON.stringify({ name: file.name, message: file.message })).toString('base64url')
        const report = percentReporter(size, onProgress)
        const attempt = (askFirst: boolean): Promise<Answer> =>
          send('POST', `${address}/v1/servers/${encodeURIComponent(serverId)}/clips`, {
            type: 'application/octet-stream',
            headers: { ...signedIn(token), 'X-Clip': clip },
            body: { bytes: size, chunks: readExactly(handle, size) },
            askFirst, signal, idleMs: uploadIdleMs, onSent: report,
          })
        const answer = await attempt(true)
        // 417: this server does not support being asked first. Nothing has been posted yet.
        const result = readPosted(answer.status === 417 ? await attempt(false) : answer)
        if (result.ok) onProgress(1)
        return result
      } catch (error) {
        if (isAbort(error)) throw error
        return error instanceof FileProblem ? { ok: false, reason: 'rejected', detail: error.message } : noAnswer(error)
      } finally {
        await handle.close()
      }
    },
  }
}

const signedIn = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}` })
const noAnswer = (error: unknown) => ({ ok: false, reason: 'offline', detail: `Network problem (${errorCode(error)})` }) as const

/* ---------- Reading the answers ---------- */

const isSuccess = ({ status }: Answer): boolean => status >= 200 && status < 300
const isId = (value: unknown): value is string => typeof value === 'string' && /^\d{1,20}$/.test(value)

function readPosted(answer: Answer): SendResult {
  if (!isSuccess(answer)) return readRefusal(answer)
  // It was accepted, readable or not. Reporting a problem here would post the same clip again.
  const { messageId, channelId } = parseObject(answer.body)
  return { ok: true, messageId: isId(messageId) ? messageId : null, channelId: isId(channelId) ? channelId : null }
}

function readServers(answer: Answer): ServersResult {
  if (isSuccess(answer)) {
    const { id, name, servers } = parseObject(answer.body)
    if (!isId(id) || typeof name !== 'string' || !Array.isArray(servers)) return { ok: false, reason: 'offline', detail: 'The answer was cut off' }
    return { ok: true, personId: id, name, servers: servers.flatMap(readServer).sort(byName) }
  }
  const refused = readRefusal(answer)
  const { reason, detail } = refused
  return { ok: false, reason: reason === 'revoked' || reason === 'offline' || reason === 'rate_limited' ? reason : 'rejected', detail }
}

function readServer(entry: Record<string, unknown> | null): DiscordServer[] {
  const { id, name, channelId, channel, blocked } = entry ?? {}
  if (!isId(id) || typeof name !== 'string') return []
  return [{
    id, name,
    channel: typeof channel === 'string' ? channel : null,
    channelUrl: isId(channelId) ? `https://discord.com/channels/${id}/${channelId}` : null,
    problem: blocked === true ? 'not_allowed' : null,
  }]
}
export const byName = (a: DiscordServer, b: DiscordServer): number => a.name.localeCompare(b.name)

function readRefusal({ status, headers, body: text }: Answer): Refused {
  const body = parseObject(text)
  // When an upload is refused half-way, the body may be cut off. The header is there in any case.
  const code = String(headers['x-error'] ?? body.error ?? '')
  const known = Object.hasOwn(REASONS, code)
  const said = known && typeof body.detail === 'string' && isHarmless(body.detail) ? `: ${body.detail}` : ''
  const detail = `HTTP ${status}${known ? `, ${code}` : ''}${said}`

  const reason = status === 413 ? 'too_big' : known ? REASONS[code]! : withoutCode(status)
  if (reason !== 'rate_limited') return { ok: false, reason, detail }
  return { ok: false, reason, retryAfterMs: retryAfter(body.retryAfterMs, Number(headers['retry-after'] ?? NaN) * 1000), detail }
}

/** 403 and 429 come from the service's host, which turns requests away by itself when there are too many. That passes. */
const withoutCode = (status: number): Reason => (status >= 500 || [403, 408, 429].includes(status) ? 'offline' : 'rejected')

const retryAfter = (...waits: unknown[]): number =>
  waits.find((ms): ms is number => typeof ms === 'number' && Number.isFinite(ms) && ms >= 0) ?? DEFAULT_RETRY_MS

/** Only short plain words and numbers. This is logged, so nothing that could be a key or the name of a file gets through. */
const isHarmless = (detail: string): boolean => detail !== '' && detail.length <= 100 && detail.split(/,? /).every((word) => /^[a-z0-9]{1,20}$/i.test(word))

/* ---------- Reading the file ---------- */

/** Something is wrong with the clip file itself, so trying again will not help. */
class FileProblem extends Error {}
const unreadable = (error: unknown): never => {
  throw new FileProblem(`The file could not be read (${errorCode(error)})`)
}

/**
 * The size was announced up front, so a file that grows is cut there and one that shrinks is an error.
 * Every chunk reuses one buffer: the previous chunk must be fully sent before the next is requested.
 */
async function* readExactly(handle: FileHandle, size: number): AsyncGenerator<Buffer> {
  const buffer = Buffer.allocUnsafeSlow(Math.min(CHUNK_BYTES, size))
  for (let position = 0; position < size; ) {
    const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, size - position), position).catch(unreadable)
    if (bytesRead === 0) throw new FileProblem('The file became shorter while it was being sent')
    position += bytesRead
    yield buffer.subarray(0, bytesRead)
  }
}

/** Reports whole percents only, and leaves 1 for when Discord has confirmed the message. */
function percentReporter(total: number, onProgress: (fraction: number) => void): (sent: number) => void {
  let last = 0
  return (sent) => {
    const percent = Math.min(99, Math.floor((sent / total) * 100))
    if (percent <= last) return
    last = percent
    onProgress(percent / 100)
  }
}
