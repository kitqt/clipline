// Signing in to Discord: open its page in the browser, wait for the redirect to a listener on this computer,
// and swap the code it carries for tokens. PKCE stands in for a client secret, which a desktop app cannot keep.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { finished } from 'node:stream/promises'
import { APP_NAME, OAUTH_PATH } from '@shared/constants'
import { AppError } from '@shared/errors'
import type { Log } from '../contracts'
import { parseObject, send, SMALL_IDLE_MS, type Answer } from './http'

/** How this app introduces itself to Discord */
export interface DiscordApp {
  clientId: string
  apiBase: string
  log: Log
}

export interface SignInOptions extends DiscordApp {
  authorizeUrl: string
  ports: readonly number[]
  timeoutMs: number
  openExternal: (url: string) => Promise<void>
  signal: AbortSignal
}

export interface Tokens {
  accessToken: string
  /** Works once: every renewal comes with a new one */
  refreshToken: string
  expiresAt: number
}

/** `keep` stores the sign-in. It runs before the browser tab says it worked, so the tab tells the truth. */
export async function signIn(options: SignInOptions, keep: (tokens: Tokens) => Promise<void>): Promise<void> {
  const state = randomBytes(32).toString('base64url')
  const verifier = randomBytes(32).toString('base64url')
  const { server, port } = await listen(options.ports)
  const redirectUri = `http://127.0.0.1:${port}${OAUTH_PATH}`

  const stopping = new AbortController()
  const stop = stopping.signal
  const cancel = (): void => stopping.abort(cancelled())
  const timer = setTimeout(
    () => stopping.abort(new AppError('timeout', 'The Discord page was open for too long without an answer. Try signing in again.')),
    options.timeoutMs,
  )
  options.signal.addEventListener('abort', cancel)
  if (options.signal.aborted) cancel()

  const finish = async (answer: URLSearchParams): Promise<void> => {
    const code = answer.get('code')
    if (!code) throw refusal(answer.get('error'))
    try {
      await keep(await exchange(options, { code, verifier, redirectUri, signal: stop }))
    } catch (error) {
      throw stop.aborted && !(error instanceof AppError) ? stop.reason : error
    }
  }

  try {
    await new Promise<void>((resolve, reject) => {
      let outcome: Promise<void> | undefined
      // While a code is being exchanged, stopping is handled by the exchange so the tab still gets a page.
      const onStop = (): void => void (outcome || reject(stop.reason))
      stop.addEventListener('abort', onStop)
      if (stop.aborted) return onStop()

      server.on('request', (request, response) => {
        const [path, query = ''] = (request.url ?? '').split('?', 2)
        const answer = new URLSearchParams(query)
        if (request.method !== 'GET' || path !== OAUTH_PATH) return void show(response, 404, problemPage('This page does not exist.'))
        // Not ours: keep waiting, so that a stray or forged request cannot end the sign-in.
        if (!sameText(answer.get('state') ?? '', state)) {
          return void show(response, 400, problemPage('This page belongs to an earlier attempt and no longer works.'))
        }
        // Browsers sometimes load an address twice; both loads get the same outcome.
        outcome ??= finish(answer)
        outcome.then(
          () => show(response, 200, successPage()).then(resolve),
          (error: unknown) =>
            show(response, 400, problemPage(error instanceof AppError ? error.message : 'Something went wrong.')).then(() => reject(error)),
        )
      })

      const address = authorizeAddress(options, { state, verifier, redirectUri })
      options.openExternal(address).catch(() =>
        reject(new AppError('failed', 'Your web browser could not be opened. Check that you have a default browser, then try again.')))
    })
  } finally {
    clearTimeout(timer)
    options.signal.removeEventListener('abort', cancel)
    server.close()
    server.closeAllConnections()
  }
}

/* ---------- Talking to Discord ---------- */

function authorizeAddress(options: SignInOptions, own: { state: string; verifier: string; redirectUri: string }): string {
  const url = new URL(options.authorizeUrl)
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: options.clientId,
    scope: 'identify guilds',
    state: own.state,
    redirect_uri: own.redirectUri,
    code_challenge: createHash('sha256').update(own.verifier).digest('base64url'),
    code_challenge_method: 'S256',
  }).toString()
  return url.toString()
}

const postForm = (url: string, fields: Record<string, string>, signal?: AbortSignal): Promise<Answer> =>
  send('POST', url, {
    type: 'application/x-www-form-urlencoded', body: new URLSearchParams(fields).toString(), idleMs: SMALL_IDLE_MS, signal,
  })

async function exchange(
  options: SignInOptions,
  own: { code: string; verifier: string; redirectUri: string; signal: AbortSignal },
): Promise<Tokens> {
  const answer = await postForm(
    `${options.apiBase}/oauth2/token`,
    {
      grant_type: 'authorization_code',
      client_id: options.clientId,
      code: own.code,
      redirect_uri: own.redirectUri,
      code_verifier: own.verifier,
    },
    own.signal,
  ).catch((error: unknown) => {
    if (own.signal.aborted) throw error
    throw unreachable()
  })

  if (answer.status !== 200) {
    options.log('discord', 'Discord refused the sign-in', { status: answer.status, error: errorName(answer) })
    if (answer.status >= 500) throw unreachable()
    if (answer.status === 429) throw new AppError('failed', 'Discord is busy right now. Wait a minute, then sign in again.')
    throw incomplete()
  }
  const tokens = readTokens(answer)
  if (tokens) return tokens
  options.log('discord', 'The sign-in answer was not complete')
  throw incomplete()
}

/** 'refused' = this sign-in is over. Anything else may pass, and then the same refresh token still works. */
export async function renew(app: DiscordApp, refreshToken: string): Promise<Tokens | 'refused' | 'offline'> {
  const answer = await postForm(`${app.apiBase}/oauth2/token`, {
    grant_type: 'refresh_token', client_id: app.clientId, refresh_token: refreshToken,
  }).catch(() => null)
  const tokens = answer?.status === 200 && readTokens(answer)
  if (tokens) return tokens
  const error = answer && errorName(answer)
  app.log('discord', 'The sign-in was not renewed', { status: answer?.status ?? null, error })
  return error === 'invalid_grant' ? 'refused' : 'offline'
}

/** Ends a sign-in at Discord, both halves of it. */
export async function revoke(app: DiscordApp, refreshToken: string): Promise<void> {
  const answer = await postForm(`${app.apiBase}/oauth2/token/revoke`, {
    token: refreshToken, token_type_hint: 'refresh_token', client_id: app.clientId,
  }).catch(() => null)
  if (answer?.status !== 200) app.log('discord', 'The sign-in could not be ended at Discord; it is no longer stored here', { status: answer?.status ?? null })
}

function readTokens(answer: Answer): Tokens | null {
  const { access_token: accessToken, refresh_token: refreshToken, expires_in: seconds } = parseObject(answer.body)
  if (typeof accessToken !== 'string' || !accessToken || typeof refreshToken !== 'string' || !refreshToken || typeof seconds !== 'number') return null
  return { accessToken, refreshToken, expiresAt: Date.now() + seconds * 1000 }
}

/** Only the short error name (such as invalid_client) is logged: the rest could repeat something secret. */
function errorName(answer: Answer): string | null {
  const { error } = parseObject(answer.body)
  return typeof error === 'string' && /^[a-z_]{1,40}$/.test(error) ? error : null
}

const refusal = (error: string | null): AppError =>
  error === 'access_denied'
    ? new AppError('denied', 'The sign-in was turned down in Discord. If that was a mistake, sign in again.')
    : incomplete()
export const cancelled = (): AppError => new AppError('cancelled', 'Signing in to Discord was cancelled.')
const incomplete = (): AppError => new AppError('failed', 'Signing in to Discord did not work. Try it again.')
const unreachable = (): AppError =>
  new AppError('offline', `${APP_NAME} could not reach Discord. Check your internet connection and try again.`)

/* ---------- Listening on this computer ---------- */

async function listen(ports: readonly number[]): Promise<{ server: Server; port: number }> {
  for (const port of ports) {
    const server = createServer()
    const ready = await new Promise<boolean>((done) => {
      server.once('error', () => done(false))
      server.listen({ host: '127.0.0.1', port, exclusive: true }, () => done(true))
    })
    if (ready) return { server, port: (server.address() as AddressInfo).port }
  }
  throw new AppError('failed', 'Another app is blocking the Discord sign-in. Restart your computer, then try again.')
}

function sameText(given: string, expected: string): boolean {
  const [a, b] = [Buffer.from(given), Buffer.from(expected)]
  return a.length === b.length && timingSafeEqual(a, b)
}

/* ---------- The page left in the browser ---------- */

async function show(response: ServerResponse, status: number, html: string): Promise<void> {
  response.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
    Connection: 'close',
  })
  response.end(html)
  await finished(response).catch(() => undefined)
}

const successPage = (): string =>
  page('You are signed in', `${APP_NAME} can now post clips to servers that have its bot.`, '#79d2a6', 'M5 13l5 5L20 7')
export const problemPage = (message: string): string =>
  page('You are not signed in', message, '#f3a65a', 'M12 5v9M12 18.5v.5')

const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`)

const page = (title: string, text: string, color: string, icon: string): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} - ${escapeHtml(APP_NAME)}</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #1d2b33; color: #ecf3f3; font: 17px/1.5 system-ui, sans-serif; }
  main { max-width: 26rem; margin: 24px; padding: 32px; border-radius: 14px; background: #25363f; }
  svg { display: block; width: 40px; height: 40px; margin-bottom: 16px; }
  h1 { margin: 0 0 8px; font-size: 24px; line-height: 1.2; }
  p { margin: 0 0 8px; color: #adc0c6; }
</style>
</head>
<body>
<main>
<svg viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icon}"/></svg>
<h1>${escapeHtml(title)}</h1>
<p>${escapeHtml(text)}</p>
<p>You can close this tab and go back to ${escapeHtml(APP_NAME)}.</p>
</main>
</body>
</html>
`
