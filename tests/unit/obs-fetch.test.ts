import { spawnSync } from 'node:child_process'
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const scripts = resolve(import.meta.dirname, '../../scripts')
const { archivesFor, checksumProblem, tarEntries, unsafeEntries } = (await import(/* @vite-ignore */ pathToFileURL(join(scripts, 'fetch-engine.mjs')).href)) as any

interface Entry { name: string; type: string; link: string }
const entry = (name: string, type = '0', link = ''): Entry => ({ name, type, link })
const unsafe = (...entries: Entry[]): string[] => unsafeEntries(entries, 'engine')

describe('choosing what to download', () => {
  it('matches the computer', () => {
    const names = (platform: string, arch: string) => archivesFor(platform, arch).map((archive: { name: string }) => archive.name)
    expect(names('darwin', 'arm64')).toEqual(['osn-0.27.41-release-osx-arm64.tar.gz', 'node-window-rendering-1.0.22-osx-arm64.tar.gz'])
    expect(names('darwin', 'x64')[0]).toBe('osn-0.27.41-release-osx-x86_64.tar.gz')
    expect(names('win32', 'x64')).toEqual(['osn-0.27.41-release-win64.tar.gz'])
    expect(() => archivesFor('win32', 'arm64')).toThrow('no recording engine')
  })
})

describe('checking what was downloaded', () => {
  it('accepts only the recorded file', () => {
    expect(checksumProblem('a', 'good', 'good', false)).toBeNull()
    expect(checksumProblem('a', 'bad', 'good', false)).toContain('not the expected file')
  })
  it('never replaces a recorded checksum, even when recording', () => {
    expect(checksumProblem('a', 'bad', 'good', true)).toContain('not the expected file')
  })
  it('stops at an unknown file and shows its checksum', () => {
    expect(checksumProblem('a', 'abc', undefined, false)).toMatch(/abc[\s\S]*--record/)
    expect(checksumProblem('a', 'abc', undefined, true)).toBeNull()
  })
  it('has a proper checksum for every recorded file', () => {
    const recorded = Object.values(JSON.parse(readFileSync(join(scripts, 'engine-checksums.json'), 'utf8')))
    expect(recorded.length).toBeGreaterThan(0)
    for (const checksum of recorded) expect(checksum).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('refusing archives that write elsewhere', () => {
  it('accepts files, folders and links that stay inside', () => {
    expect(unsafe(
      entry('./', '5'),
      entry('engine/', '5'), entry('./engine/a.js'), entry('engine/lib/current', '2', 'versions/a'),
      entry('engine/lib/up', '2', '../a.js'), entry('engine/b.js', '1', 'engine/a.js'),
    )).toEqual([])
  })
  it.each([
    ['a parent folder', entry('engine/../../x')],
    ['a parent folder that leads back', entry('engine/../engine/x')],
    ['an absolute path', entry('/etc/x')],
    ['a drive', entry('C:/x')],
    ['backslashes', entry('engine\\..\\..\\x')],
    ['another folder', entry('other/x')],
    ['a folder that only starts the same', entry('engine-2/x')],
    ['a link to an absolute path', entry('engine/x', '2', '/etc')],
    ['a link that climbs out', entry('engine/x', '2', '../../y')],
    ['a hard link that climbs out', entry('engine/x', '1', '../y')],
    ['a device', entry('engine/x', '3')],
    ['a link in place of the top folder', entry('./', '2', '/etc')],
  ])('refuses %s', (_what, bad) => expect(unsafe(entry('engine/', '5'), bad)).toEqual([bad.name]))
  it('refuses to write through a link', () => {
    expect(unsafe(entry('engine/lib', '2', 'other'), entry('engine/lib/x'))).toEqual(['engine/lib/x'])
  })
})

describe.skipIf(process.platform === 'win32')('reading an archive made by tar', () => {
  let folder: string
  beforeEach(() => void (folder = mkdtempSync(join(tmpdir(), 'clipline-tar-'))))
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  it.each(['ustar', 'pax', 'gnutar'])('finds every entry in %s format, long names included', async (format) => {
    const long = format === 'ustar' ? 'short' : 'n'.repeat(180)
    mkdirSync(join(folder, 'engine', long), { recursive: true })
    writeFileSync(join(folder, 'engine', long, 'file.bin'), Buffer.alloc(3000, 1))
    writeFileSync(join(folder, 'engine', 'empty'), '')
    symlinkSync(join(long, 'file.bin'), join(folder, 'engine', 'link'))
    linkSync(join(folder, 'engine', 'empty'), join(folder, 'engine', 'zz-hard'))
    const { status, stdout } = spawnSync('tar', ['-czf', '-', '--format', format, 'engine'], { cwd: folder, env: { ...process.env, COPYFILE_DISABLE: '1' } })
    expect(status).toBe(0)

    const data = gunzipSync(stdout)
    const read = async (size: number): Promise<Entry[]> => {
      const pieces = Array.from({ length: Math.ceil(data.length / size) }, (_, index) => data.subarray(index * size, (index + 1) * size))
      const entries: Entry[] = []
      for await (const found of tarEntries(Readable.from(pieces))) entries.push(found)
      return entries
    }
    const entries = await read(700)
    expect(entries.map((found) => found.name.replace(/\/$/, '')).sort()).toEqual(
      ['engine', 'engine/empty', 'engine/link', `engine/${long}`, `engine/${long}/file.bin`, 'engine/zz-hard'].sort(),
    )
    expect(entries.find((found) => found.type === '2')).toMatchObject({ name: 'engine/link', link: `${long}/file.bin` })
    expect(entries.filter((found) => found.type === '1')).toHaveLength(1)
    expect(await read(data.length)).toEqual(entries)
    expect(unsafeEntries(entries, 'engine')).toEqual([])
  })
})
