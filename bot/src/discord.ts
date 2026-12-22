// Requests to Discord, either as the bot or on behalf of the person who signed in.
import { Refusal, type Host } from './host'

const USER_AGENT = 'DiscordBot (clipline, 1) Clipline'
const DEFAULT_RETRY_MS = 5000
const ANSWER_WITHIN_MS = 10_000

export interface Answer {
  status: number
  ok: boolean
  body: Record<string, unknown>
  /** Discord's own error number, for example 10003 for "Unknown Channel" */
  code: number | null
  retryAfterMs: number
  /** Turned away before reaching Discord's API. Happens to addresses that many programs share */
  addressBlocked: boolean
}

interface Options {
  method?: string
  /** Sent as JSON */
  json?: unknown
  body?: ReadableStream<Uint8Array>
  type?: string
  withinMs?: number
}

export const asBot = (host: Host, path: string, options?: Options): Promise<Answer> =>
  ask(host, path, `Bot ${host.botToken}`, options)

export const asPerson = (host: Host, path: string, accessToken: string): Promise<Answer> => ask(host, path, `Bearer ${accessToken}`)

async function ask(host: Host, path: string, authorization: string, options: Options = {}): Promise<Answer> {
  const { method = 'GET', json, body, type = 'application/json', withinMs = ANSWER_WITHIN_MS } = options
  const headers: Record<string, string> = { Authorization: authorization, 'User-Agent': USER_AGENT }
  if (json !== undefined || body) headers['Content-Type'] = type
  let response: Response
  let text: string
  try {
    response = await fetch(host.discordApi + path, {
      method, headers,
      body: json === undefined ? body : JSON.stringify(json),
      // An upload takes as long as it takes; the sender's connection already limits it.
      signal: body ? undefined : AbortSignal.timeout(withinMs),
      ...(body ? { duplex: 'half' } : {}),
    } as RequestInit)
    text = await response.text()
  } catch {
    throw new Refusal(502, 'discord_down', 'no answer')
  }
  const parsed = parse(text)
  const { status } = response
  const answer: Answer = {
    status,
    ok: response.ok,
    body: parsed ?? {},
    code: typeof parsed?.code === 'number' ? parsed.code : null,
    retryAfterMs: retryAfter(parsed?.retry_after, response.headers.get('Retry-After')),
    addressBlocked: !parsed && (status === 429 || status === 403),
  }
  if (!answer.ok) host.log('discord said no', { status, code: answer.code, addressBlocked: answer.addressBlocked ? 1 : 0 })
  return answer
}

/** For answers that mean the same whatever was asked. */
export function failure(answer: Answer): Refusal {
  const detail = `HTTP ${answer.status}${answer.code === null ? '' : `, code ${answer.code}`}${answer.addressBlocked ? ', address blocked' : ''}`
  if (answer.status === 429 || answer.addressBlocked) return new Refusal(429, 'rate_limited', detail, answer.retryAfterMs)
  if (answer.status >= 500) return new Refusal(502, 'discord_down', detail)
  return new Refusal(502, 'rejected', detail)
}

function parse(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function retryAfter(...seconds: unknown[]): number {
  const value = seconds.map((entry) => parseFloat(String(entry))).find((entry) => Number.isFinite(entry) && entry >= 0)
  return value === undefined ? DEFAULT_RETRY_MS : Math.ceil(value * 1000)
}
