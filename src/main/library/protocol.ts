// Serves clips, screenshots and thumbnails to the interface as clip://video/<id> (the file itself) and clip://thumb/<id>.
import { open, stat, type FileHandle } from 'node:fs/promises'
import { extname } from 'node:path'
import { protocol } from 'electron'
import { MEDIA_SCHEME } from '@shared/constants'
import type { Library } from '../contracts'

type MediaSource = Pick<Library, 'get' | 'thumbnailPath'>

const CHUNK_BYTES = 256 * 1024
/** MOV and MKV go by the name of the close relative that Chromium officially supports. */
const TYPES: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/webm', '.png': 'image/png', '.jpg': 'image/jpeg',
}

/** Call before the app is ready. Without these privileges <video> cannot stream or seek. */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  ])
}

/** Call once the app is ready. */
export function handleMediaProtocol(library: MediaSource): void {
  protocol.handle(MEDIA_SCHEME, (request) => mediaResponse(request, library))
}

export async function mediaResponse(request: Request, library: MediaSource): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } })
  const file = findFile(request.url, library)
  const info = file && (await stat(file.path).catch(() => null))
  if (!file || !info?.isFile()) return new Response(null, { status: 404 })

  const { size } = info
  const range = parseRange(request.headers.get('range'), size)
  // The page has to read a clip's sound to draw it. Nothing but our own page ever runs in this app.
  const headers = { 'Content-Type': file.type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' }
  if (range === 'unsatisfiable') {
    return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } })
  }
  const { start, end } = range ?? { start: 0, end: size - 1 }
  const length = end - start + 1
  return new Response(request.method === 'HEAD' || length === 0 ? null : streamFile(file.path, start, length, request.signal), {
    status: range ? 206 : 200,
    headers: { ...headers, 'Content-Length': String(length), ...(range && { 'Content-Range': `bytes ${start}-${end}/${size}` }) },
  })
}

/** The address only ever names a clip by id; the path always comes from the library. */
function findFile(address: string, library: MediaSource): { path: string; type: string } | null {
  const { hostname, pathname } = new URL(address)
  let id: string
  try {
    id = decodeURIComponent(pathname.slice(1))
  } catch {
    return null
  }
  const path = hostname === 'video' ? library.get(id)?.filePath : hostname === 'thumb' ? library.thumbnailPath(id) : null
  return path ? { path, type: TYPES[extname(path).toLowerCase()] ?? 'video/mp4' } : null
}

/** `end` is inclusive. Null means "send the whole file", which is also the standard's answer to a header it cannot use. */
function parseRange(header: string | null, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header?.trim() ?? '')
  if (!match || (!match[1] && !match[2])) return null
  const [first, last] = [match[1], match[2]].map((digits) => (digits ? Number(digits) : null))
  // "-500" asks for the last 500 bytes.
  if (first == null) return last === 0 || size === 0 ? 'unsatisfiable' : { start: Math.max(0, size - last!), end: size - 1 }
  if (last != null && last < first) return null
  return first >= size ? 'unsatisfiable' : { start: first, end: Math.min(last ?? Infinity, size - 1) }
}

/**
 * Reads only as fast as the player asks. The file is opened on the first read, so an unused answer holds nothing open,
 * and closed at the end, on failure, or when the player goes away (an open file cannot be deleted on Windows).
 */
function streamFile(path: string, start: number, length: number, signal: AbortSignal): ReadableStream<Uint8Array> {
  const end = start + length
  let position = start
  let handle: FileHandle | undefined
  let finished = false
  const finish = async (): Promise<void> => {
    finished = true
    signal.removeEventListener('abort', onAbort)
    await handle?.close()
  }
  let onAbort = (): void => undefined

  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        onAbort = () => {
          controller.error(signal.reason)
          void finish()
        }
        if (signal.aborted) onAbort()
        else signal.addEventListener('abort', onAbort)
      },
      async pull(controller) {
        try {
          handle ??= await open(path)
          // Stopped while the file was being opened.
          if (finished) return void (await handle.close())
          const buffer = new Uint8Array(Math.min(CHUNK_BYTES, end - position))
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, position)
          if (finished) return
          if (bytesRead === 0) throw new Error('The file became shorter while it was being read')
          position += bytesRead
          controller.enqueue(buffer.subarray(0, bytesRead))
          if (position < end) return
          controller.close()
          await finish()
        } catch (error) {
          if (finished) return
          await finish()
          throw error
        }
      },
      cancel: finish,
    },
    { highWaterMark: 0 },
  )
}
