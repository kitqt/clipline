// One HTTP exchange with Discord or with the bot service.
import http, { type IncomingHttpHeaders } from 'node:http'
import https from 'node:https'
import { setImmediate as afterPoll } from 'node:timers/promises'
import { APP_ID, APP_NAME } from '@shared/constants'

/** Discord blocks requests that do not identify themselves in this format. */
const USER_AGENT = `DiscordBot (${APP_ID}, 1) ${APP_NAME}`

/** For requests without a file: give up after this long without any bytes moving */
export const SMALL_IDLE_MS = 15_000
/** How long to wait for "100 Continue" before sending anyway, since servers may ignore the question. */
const CONTINUE_WAIT_MS = 1000

export interface Answer {
  status: number
  headers: IncomingHttpHeaders
  body: string
}

interface SendOptions {
  type?: string
  headers?: Record<string, string>
  /** Text is sent in one go; a stream is sent piece by piece and must add up to exactly `bytes` */
  body?: string | { bytes: number; chunks: AsyncIterable<Buffer> }
  /** Ask the server for permission first, so a refusal arrives before the upload starts */
  askFirst?: boolean
  signal?: AbortSignal
  /** Give up after this long without any bytes moving */
  idleMs: number
  onSent?: (bytes: number) => void
}

/** Rejects only when no answer arrived: AbortError when stopped, otherwise a network error. */
export async function send(method: 'GET' | 'POST' | 'DELETE', address: string, options: SendOptions): Promise<Answer> {
  const { body, signal, idleMs, onSent } = options
  if (signal?.aborted) throw abortError()

  const headers: Record<string, string | number> = { 'User-Agent': USER_AGENT, ...options.headers }
  if (body) headers['Content-Length'] = typeof body === 'string' ? Buffer.byteLength(body) : body.bytes
  if (options.type) headers['Content-Type'] = options.type
  if (options.askFirst) headers['Expect'] = '100-continue'

  // agent: false opens a fresh connection. A reused one may have been closed by the server in the meantime.
  const request = (address.startsWith('https:') ? https : http).request(address, { method, headers, agent: false })
  const idle = setTimeout(() => request.destroy(networkError('ETIMEDOUT')), idleMs)
  const closed = new Promise<void>((done) => request.once('close', done))
  let answered = false
  // Once an answer is arriving the message may already be posted, so stopping no longer applies.
  const stop = (): void => void (answered || request.destroy(abortError()))
  signal?.addEventListener('abort', stop)

  const answer = new Promise<Answer>((resolve, reject) => {
    // When the connection breaks after an answer has begun, what arrived of it counts: see finish()
    request.on('error', (error) => answered || reject(error))
    request.on('response', (response) => {
      answered = true
      const parts: Buffer[] = []
      const finish = (): void =>
        resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(parts).toString('utf8') })
      response.on('data', (part: Buffer) => {
        idle.refresh()
        parts.push(part)
      })
      response.on('end', finish)
      // The connection was cut during the answer: the status alone still says what happened.
      response.on('error', finish)
      response.on('close', finish)
    })
  })

  const writeStream = async (chunks: AsyncIterable<Buffer>): Promise<void> => {
    if (options.askFirst) {
      request.flushHeaders()
      await Promise.race([permission(request), closed])
    }
    let sent = 0
    for await (const chunk of chunks) {
      if (answered || request.destroyed) return
      const failed = await Promise.race([new Promise((done) => request.write(chunk, done)), closed.then(() => true)])
      if (failed) return
      idle.refresh()
      onSent?.((sent += chunk.length))
      // Let an early answer be read before writing more: if the server has already closed the connection,
      // the next write fails and Node throws the unread answer away. Two turns guarantee one full read pass.
      await afterPoll()
      await afterPoll()
    }
    request.end()
  }

  let writing: Promise<void> = Promise.resolve()
  if (typeof body === 'object') writing = writeStream(body.chunks).catch((error: Error) => void request.destroy(error))
  else request.end(body)

  try {
    return await answer
  } finally {
    clearTimeout(idle)
    signal?.removeEventListener('abort', stop)
    request.destroy()
    await writing
  }
}

function permission(request: http.ClientRequest): Promise<void> {
  return new Promise((done) => {
    const timer = setTimeout(done, CONTINUE_WAIT_MS)
    const go = (): void => {
      clearTimeout(timer)
      done()
    }
    request.once('continue', go)
    request.once('response', go)
    request.once('close', go)
  })
}

export const abortError = (): DOMException => new DOMException('The upload was stopped.', 'AbortError')
export const isAbort = (error: unknown): boolean => error instanceof Error && error.name === 'AbortError'
const networkError = (code: string): Error => Object.assign(new Error(`Network problem (${code})`), { code })
export const errorCode = (error: unknown): string => String((error as NodeJS.ErrnoException | null)?.code ?? 'unknown')

export function parseObject(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}
