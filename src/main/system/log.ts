// The app's log file: one current file and one older copy.
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { inspect } from 'node:util'
import type { Log } from '../contracts'

const MAX_BYTES = 1024 * 1024
const HIDDEN = '[hidden]'

export function createLog(options: { dir: string }): Log {
  const file = join(options.dir, 'app.log')
  const older = join(options.dir, 'app.old.log')
  let size: number | null = null

  return (area, message, detail) => {
    try {
      const extra = detail === undefined ? '' : ` ${describe(detail)}`
      const line = `${new Date().toISOString()} [${area}] ${redact(`${message}${extra}`)}\n`
      size ??= open(options.dir, file)
      if (size > 0 && size + Buffer.byteLength(line) > MAX_BYTES) {
        // If the old copy is open elsewhere on Windows, keep writing and try again with the next line.
        try {
          renameSync(file, older)
          size = 0
        } catch {}
      }
      appendFileSync(file, line)
      size += Buffer.byteLength(line)
    } catch {
      // Logging must never be the thing that breaks the app. Look at the folder afresh next time.
      size = null
    }
  }
}

function open(dir: string, file: string): number {
  mkdirSync(dir, { recursive: true })
  return statSync(file, { throwIfNoEntry: false })?.size ?? 0
}

function describe(detail: unknown): string {
  return typeof detail === 'string' ? detail : inspect(detail, { depth: 4, breakLength: Infinity, maxStringLength: 2000 })
}

/** A safety net. Callers must not pass secrets in the first place. */
export function redact(text: string): string {
  return text
    // Webhook addresses, also when percent-encoded inside another address
    .replace(/(webhooks(?:\/|%2F))\d+(?:\/|%2F)[\w.~-]+/gi, `$1${HIDDEN}`)
    .replace(/\b(Bearer)\s+[\w.~+/=-]{8,}/gi, `$1 ${HIDDEN}`)
    // Discord's tokens, which may contain dots: "the refresh token abc.def was refused", tokens: [ 'abc.def' ]
    .replace(/((?:token|bearer)s?\W{1,6})[\w.~+/=-]{30,}/gi, `$1${HIDDEN}`)
    // token=..., "access_token": "...", clientSecret: '...', code_verifier=...
    .replace(/((?:token|secret|verifier|password|authorization)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s"',;&)}\]]+)/gi, `$1${HIDDEN}`)
    // code=... in addresses. Plain numbers are exit codes and worth keeping
    .replace(/\b(code(?:=|%3D))(?!-?\d{1,10}\b)[^\s"'&#)]+/gi, `$1${HIDDEN}`)
    .replace(/\b(code["']?\s*:\s*["'])[A-Za-z0-9]{20,}/g, `$1${HIDDEN}`)
    // Any other run this long looks like a key
    .replace(/[\w-]{60,}/g, HIDDEN)
}
