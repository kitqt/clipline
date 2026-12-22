// Downloads the recording engine for this computer into vendor/engine, after checking that it is exactly the file
// that was tested with this app.
//
//   node scripts/fetch-engine.mjs [--platform darwin|win32] [--arch arm64|x64] [--record]
//
// --record trusts the downloaded files and writes their checksums to engine-checksums.json. Use it only after
// deciding to move to a new engine version.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createGunzip } from 'node:zlib'

const ENGINE = 'https://s3-us-west-2.amazonaws.com/obsstudionodes3.streamlabs.com/osn-0.27.41-release-'
const MAC_PREVIEW = 'https://slobs-node-window-rendering.s3-us-west-2.amazonaws.com/node-window-rendering-1.0.22-osx-'
const TARGETS = { 'darwin-arm64': ['osx-arm64', 'arm64'], 'darwin-x64': ['osx-x86_64', 'x86_64'], 'win32-x64': ['win64'] }

const root = resolve(import.meta.dirname, '..')
const downloads = join(root, 'vendor', 'downloads')
const checksumFile = join(import.meta.dirname, 'engine-checksums.json')

/** Each archive holds exactly one folder. The engine comes first; the macOS live preview is an extra. */
export function archivesFor(platform, arch) {
  const target = TARGETS[`${platform}-${arch}`]
  if (!target) throw new Error(`There is no recording engine for ${platform}-${arch}. Available: ${Object.keys(TARGETS).join(', ')}.`)
  const [engine, preview] = target
  const list = [{ url: `${ENGINE}${engine}.tar.gz`, folder: 'obs-studio-node' }]
  if (preview) list.push({ url: `${MAC_PREVIEW}${preview}.tar.gz`, folder: 'node-window-rendering' })
  return list.map((archive) => ({ ...archive, name: archive.url.split('/').at(-1) }))
}

/** Null when the file may be used; otherwise why not. */
export function checksumProblem(name, actual, known, record) {
  if (known === actual || (record && !known)) return null
  if (known) return `${name} is not the expected file.\n  expected ${known}\n  got      ${actual}\nIt was deleted. Nothing was installed from it.`
  return `No checksum is recorded for ${name}, so it cannot be verified. Its SHA-256 is\n  ${actual}\nIf you trust it, run this again with --record.`
}

const text = (block, start, length) => {
  const field = block.subarray(start, start + length)
  const end = field.indexOf(0)
  return field.subarray(0, end < 0 ? length : end).toString('utf8')
}

/** Long names are stored as "<length> path=<name>\n" records in an entry of their own. */
function paxFields(data) {
  const fields = {}
  for (let at = 0; at < data.length; ) {
    const space = data.indexOf(32, at)
    const length = Number(data.subarray(at, space))
    if (space < 0 || !length) break
    const [key, ...value] = data.subarray(space + 1, at + length - 1).toString('utf8').split('=')
    fields[key] = value.join('=')
    at += length
  }
  return fields
}

/** Lists a tar stream without unpacking it: { name, type, link } per entry, where type is tar's own letter. */
export async function* tarEntries(stream) {
  let buffer = Buffer.alloc(0)
  let skip = 0
  let extra = null
  let long = {}
  for await (const chunk of stream) {
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk
    for (;;) {
      if (skip) {
        const step = Math.min(skip, buffer.length)
        buffer = buffer.subarray(step)
        skip -= step
        if (skip) break
      }
      if (extra) {
        if (buffer.length < extra.padded) break
        const data = buffer.subarray(0, extra.size)
        if (extra.type === 'x') {
          const { path, linkpath } = paxFields(data)
          long = { ...long, ...(path && { name: path }), ...(linkpath && { link: linkpath }) }
        } else if (extra.type !== 'g') long[extra.type === 'L' ? 'name' : 'link'] = text(data, 0, data.length)
        buffer = buffer.subarray(extra.padded)
        extra = null
      }
      if (buffer.length < 512) break
      const header = buffer.subarray(0, 512)
      buffer = buffer.subarray(512)
      if (header.every((byte) => byte === 0)) continue
      const size = header[124] & 0x80 ? Number(header.readBigUInt64BE(128)) : parseInt(text(header, 124, 12).trim() || '0', 8)
      const padded = Math.ceil(size / 512) * 512
      const type = text(header, 156, 1) || '0'
      if ('xgLK'.includes(type)) {
        extra = { type, size, padded }
        continue
      }
      const prefix = text(header, 257, 5) === 'ustar' ? text(header, 345, 155) : ''
      const name = text(header, 0, 100)
      yield { name: prefix ? `${prefix}/${name}` : name, link: text(header, 157, 100), ...long, type }
      long = {}
      skip = padded
    }
  }
  if (skip || extra || buffer.length) throw new Error('The archive is cut off')
}

/** Names of entries that would write, or point, outside the one folder the archive should contain. */
export function unsafeEntries(entries, folder) {
  const inside = (path) => !/^([a-z]:|[\\/])/i.test(path) && !path.includes('\\') && `${posix.normalize(path)}/`.startsWith(`${folder}/`)
  const links = new Set(entries.filter((entry) => entry.type === '2').map((entry) => posix.normalize(entry.name)))
  const throughLink = (path) => {
    const parts = posix.normalize(path).split('/')
    return parts.some((_, index) => index > 0 && links.has(parts.slice(0, index).join('/')))
  }
  const safe = ({ name, type, link }) => {
    // Some archives begin with an entry for the folder they are unpacked in, which writes nothing.
    if (type === '5' && (name === './' || name === '.')) return true
    if (!inside(name) || name.split('/').includes('..') || throughLink(name)) return false
    // A symbolic link counts from its own folder, a hard link from the top of the archive.
    if (type === '2') return !link.startsWith('/') && inside(posix.join(posix.dirname(name), link))
    if (type === '1') return inside(link) && !throughLink(link)
    return type === '0' || type === '5'
  }
  return entries.filter((entry) => !safe(entry)).map((entry) => entry.name)
}

const sha256 = async (file) => {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  return hash.digest('hex')
}

async function download({ name, url }) {
  const file = join(downloads, name)
  if (existsSync(file)) {
    console.log(`Using ${name}, which was downloaded before.`)
    return file
  }
  const response = await fetch(url)
  if (!response.ok || !response.body) throw new Error(`Could not download ${url}: ${response.status} ${response.statusText}`)
  const total = Number(response.headers.get('content-length'))
  console.log(`Downloading ${name}${total ? ` (${Math.round(total / 1e6)} MB)` : ''} ...`)
  const partial = `${file}.part`
  await pipeline(Readable.fromWeb(response.body), createWriteStream(partial))
  renameSync(partial, file)
  return file
}

async function unpack(file, { name, folder }, target) {
  const entries = []
  const gunzip = createGunzip()
  // Reading the list and unzipping fail together, whichever has the problem.
  await Promise.all([
    pipeline(createReadStream(file), gunzip),
    (async () => {
      for await (const entry of tarEntries(gunzip)) entries.push(entry)
    })(),
  ])
  const unsafe = unsafeEntries(entries, folder)
  if (!entries.length || unsafe.length) throw new Error(`${name} was refused: it would write outside its folder (${unsafe.slice(0, 3).join(', ') || 'it is empty'}).`)

  const temporary = join(target, `.unpacking-${process.pid}`)
  rmSync(temporary, { recursive: true, force: true })
  mkdirSync(temporary, { recursive: true })
  try {
    // Windows has its own tar; another one earlier in the path may not understand drive letters.
    const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
    const { status, error } = spawnSync(tar, ['-xzf', file], { cwd: temporary, stdio: 'inherit' })
    if (error || status !== 0) throw new Error(`Could not unpack ${name}${error ? `: ${error.message}` : ''}`)
    rmSync(join(target, folder), { recursive: true, force: true })
    renameSync(join(temporary, folder), join(target, folder))
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      platform: { type: 'string', default: process.platform },
      arch: { type: 'string', default: process.arch },
      record: { type: 'boolean', default: false },
    },
  })
  const { platform, arch, record } = values
  const archives = archivesFor(platform, arch)
  const target = join(root, 'vendor', 'engine', `${platform}-${arch}`)
  mkdirSync(downloads, { recursive: true })
  mkdirSync(target, { recursive: true })

  for (const archive of archives) {
    const { name, folder } = archive
    const file = await download(archive)
    const actual = await sha256(file)
    const checksums = JSON.parse(readFileSync(checksumFile, 'utf8'))
    const problem = checksumProblem(name, actual, checksums[name], record)
    if (problem) {
      if (checksums[name]) rmSync(file)
      throw new Error(problem)
    }
    if (!checksums[name]) writeFileSync(checksumFile, `${JSON.stringify({ ...checksums, [name]: actual }, null, 2)}\n`)
    console.log(`Unpacking ${name} ...`)
    await unpack(file, archive, target)
    console.log(`Ready: ${join('vendor', 'engine', `${platform}-${arch}`, folder)}`)
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`\n${error.message}`)
    process.exitCode = 1
  })
}
