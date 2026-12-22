import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import * as fsPromises from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { protocol } from 'electron'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Clip } from '@shared/types'
import { handleMediaProtocol, mediaResponse, registerMediaScheme } from '../../src/main/library/protocol'

vi.mock('electron', () => ({ protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() } }))

/** Counts the files the module has open. */
const files = vi.hoisted(() => ({ open: 0, opened: 0 }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof fsPromises>()
  return {
    ...real,
    open: async (path: string) => {
      const handle = await real.open(path)
      files.open++
      files.opened++
      const close = handle.close.bind(handle)
      let closed = false
      handle.close = async () => {
        if (!closed) files.open--
        closed = true
        await close()
      }
      return handle
    },
  }
})

const SIZE = 1_000_000
const content = Buffer.from(Uint8Array.from({ length: SIZE }, (_, index) => (index * 7) % 251))
let dir: string

/** Everything but these is an MP4. */
const OTHERS: Record<string, string> = { matroska: 'Recording.MKV', quicktime: 'x.mov', web: 'x.webm', shot: 'x.png' }
const library = {
  get: (id: string) =>
    ['a', 'gone', 'empty', 'short', ...Object.keys(OTHERS)].includes(id) ? ({ id, filePath: join(dir, OTHERS[id] ?? `${id}.mp4`) } as Clip) : null,
  thumbnailPath: (id: string) => (id === 'a' ? join(dir, 'a.jpg') : null),
}
const ask = (address: string, range?: string, init: RequestInit = {}): Promise<Response> =>
  mediaResponse(new Request(address, { ...init, headers: range ? { Range: range } : {} }), library)
const body = async (response: Response): Promise<Buffer> => Buffer.from(await response.arrayBuffer())

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'clipline protocol '))
  for (const id of ['a', 'short']) writeFileSync(join(dir, `${id}.mp4`), content)
  writeFileSync(join(dir, 'empty.mp4'), '')
  writeFileSync(join(dir, 'a.jpg'), 'picture')
  for (const name of Object.values(OTHERS)) writeFileSync(join(dir, name), 'content')
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))
beforeEach(() => void Object.assign(files, { open: 0, opened: 0 }))

describe('whole files', () => {
  it('sends the video with its type and length', async () => {
    const response = await ask('clip://video/a')
    expect(response.status).toBe(200)
    expect(Object.fromEntries(response.headers)).toEqual({ 'content-type': 'video/mp4', 'content-length': `${SIZE}`, 'accept-ranges': 'bytes', 'access-control-allow-origin': '*' })
    expect((await body(response)).equals(content)).toBe(true)
    expect(files).toEqual({ open: 0, opened: 1 })
  })

  it('sends the thumbnail', async () => {
    const response = await ask('clip://thumb/a')
    expect(response.headers.get('content-type')).toBe('image/jpeg')
    expect((await body(response)).toString()).toBe('picture')
  })

  it.each([['matroska', 'video/webm'], ['quicktime', 'video/mp4'], ['web', 'video/webm'], ['shot', 'image/png']])('sends %s as %s', async (id, type) => {
    const response = await ask(`clip://video/${id}`)
    expect([response.status, response.headers.get('content-type')]).toEqual([200, type])
    await response.body!.cancel()
  })

  it('answers HEAD without opening the file', async () => {
    const response = await ask('clip://video/a', undefined, { method: 'HEAD' })
    expect([response.status, response.headers.get('content-length'), response.body]).toEqual([200, `${SIZE}`, null])
    expect(files.opened).toBe(0)
  })
})

describe('ranges', () => {
  it.each([
    ['bytes=0-', 0, SIZE - 1],
    ['bytes=0-0', 0, 0],
    ['bytes=100-299999', 100, 299_999],
    ['bytes=999990-', 999_990, SIZE - 1],
    ['bytes=500-99999999', 500, SIZE - 1],
    ['bytes=-10', SIZE - 10, SIZE - 1],
    ['bytes=-99999999', 0, SIZE - 1],
  ])('%s', async (range, start, end) => {
    const response = await ask('clip://video/a', range)
    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe(`bytes ${start}-${end}/${SIZE}`)
    expect(response.headers.get('content-length')).toBe(`${end - start + 1}`)
    expect((await body(response)).equals(content.subarray(start, end + 1))).toBe(true)
    expect(files.open).toBe(0)
  })

  it.each([['a', `bytes=${SIZE}-`], ['a', 'bytes=-0'], ['empty', 'bytes=0-']])('refuses %s %s', async (id, range) => {
    const response = await ask(`clip://video/${id}`, range)
    expect(response.status).toBe(416)
    expect(response.headers.get('content-range')).toBe(`bytes */${id === 'a' ? SIZE : 0}`)
  })

  it.each(['bytes=5-2', 'bytes=-', 'bytes=0-1,5-6', 'lines=1-2', 'nonsense'])('ignores %s', async (range) => {
    const response = await ask('clip://video/a', range)
    expect([response.status, response.headers.get('content-length')]).toEqual([200, `${SIZE}`])
  })
})

describe('refusals', () => {
  it.each([
    'clip://video/unknown', 'clip://video/gone', 'clip://thumb/gone', 'clip://other/a', 'clip://video/', 'clip://video/%E0%A4%A',
    'clip://video/..%2F..%2Fetc%2Fpasswd', 'clip://video//etc/passwd',
  ])('%s is not found', async (address) => {
    expect((await ask(address)).status).toBe(404)
  })

  it('allows reading only', async () => {
    expect((await ask('clip://video/a', undefined, { method: 'POST', body: 'x' })).status).toBe(405)
  })

  it('sends an empty file as empty', async () => {
    const response = await ask('clip://video/empty')
    expect([response.status, (await body(response)).length]).toEqual([200, 0])
  })
})

describe('stopping early', () => {
  it('reads only what is asked for and closes when the player goes away', async () => {
    const reader = (await ask('clip://video/a')).body!.getReader()
    expect(files.opened).toBe(0)
    expect((await reader.read()).value!.length).toBeLessThan(SIZE / 2)
    expect(files.open).toBe(1)
    await reader.cancel()
    expect(files.open).toBe(0)
  })

  it('closes when it is cancelled in the middle of a read', async () => {
    const reader = (await ask('clip://video/a')).body!.getReader()
    const reading = reader.read()
    await reader.cancel()
    await reading
    await vi.waitFor(() => expect(files).toEqual({ open: 0, opened: 1 }))
  })

  it('closes when the request is aborted', async () => {
    const abort = new AbortController()
    const response = await ask('clip://video/a', undefined, { signal: abort.signal })
    const reader = response.body!.getReader()
    await reader.read()
    abort.abort()
    await expect(reader.read()).rejects.toThrow()
    await vi.waitFor(() => expect(files.open).toBe(0))
  })

  it('fails and closes when the file shrinks while it is being sent', async () => {
    const reader = (await ask('clip://video/short')).body!.getReader()
    await reader.read()
    truncateSync(join(dir, 'short.mp4'), 10)
    await expect(reader.read()).rejects.toThrow('shorter')
    expect(files.open).toBe(0)
  })
})

it('registers a scheme that can stream', () => {
  registerMediaScheme()
  handleMediaProtocol(library)
  expect(protocol.registerSchemesAsPrivileged).toHaveBeenCalledWith([
    { scheme: 'clip', privileges: expect.objectContaining({ standard: true, secure: true, stream: true }) },
  ])
  expect(protocol.handle).toHaveBeenCalledWith('clip', expect.any(Function))
})
