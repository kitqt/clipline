import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { APP_ID, APP_NAME, OAUTH_PATH, OAUTH_PORTS } from '@shared/constants'

const root = resolve(import.meta.dirname, '../..')
const read = (file: string): string => readFileSync(join(root, file), 'utf8')
const load = (path: string): Promise<any> => import(/* @vite-ignore */ pathToFileURL(path).href)

const { createConfig, findProblems } = await load(join(root, 'electron-builder.config.mjs'))
const packageJson = JSON.parse(read('package.json'))

describe('packaging config', () => {
  it('is accepted by electron-builder, signed or not', async () => {
    // The packager's own check, so a misspelt option fails here and not in the middle of a build.
    const { validateConfiguration } = await load(join(root, 'node_modules/app-builder-lib/out/util/config/config.js'))
    const signed = { CSC_LINK: 'x', WIN_CSC_LINK: 'x', APPLE_ID: 'x', APPLE_APP_SPECIFIC_PASSWORD: 'x', APPLE_TEAM_ID: 'x' }
    for (const env of [{}, signed]) await validateConfiguration(createConfig(env), { isEnabled: false })
  })

  it('uses the same name and id as the app', () => {
    const config = createConfig({})
    expect(config.appId).toBe(APP_ID)
    expect(config.productName).toBe(APP_NAME)
    expect(packageJson.productName).toBe(APP_NAME)
  })

  it('gives each system only its own engine', () => {
    const { mac, win, extraResources } = createConfig({})
    expect(mac.extraResources).toEqual([expect.objectContaining({ from: 'vendor/engine/darwin-${arch}', to: 'engine' })])
    expect(win.extraResources).toEqual([expect.objectContaining({ from: 'vendor/engine/win32-${arch}', to: 'engine' })])
    expect(JSON.stringify(extraResources)).not.toContain('vendor')
  })

  it('leaves out only the parts of the engine that are not used', async () => {
    const { FileMatcher } = await load(join(root, 'node_modules/app-builder-lib/out/fileMatcher.js'))
    const { mac, win } = createConfig({})
    const packed = ([{ filter }]: { filter: string[] }[], names: string[]): string[] => {
      const keeps = new FileMatcher('/engine', '/app', (text: string) => text, filter).createFilter()
      return names.filter((name) => keeps(`/engine/obs-studio-node/${name}`, { isDirectory: () => false }))
    }
    const windows = [
      'obs64.exe', 'obs.dll', 'obs_studio_client.node', 'index.js', 'package.json', 'ffmpeg.exe', 'avcodec-61.dll', 'libobs-d3d11.dll',
      'obs-ffmpeg-mux.exe', 'obs-nvenc-test.exe', 'obs-qsv-test.exe', 'obs-amf-test.exe', 'data/libobs/default.effect',
      ...['win-capture', 'win-dshow', 'win-wasapi', 'image-source', 'obs-text', 'obs-x264', 'obs-nvenc', 'obs-qsv11', 'obs-ffmpeg', 'd3dcompiler_47']
        .map((name) => `obs-plugins/64bit/${name}.dll`),
      'data/obs-plugins/win-capture/graphics-hook64.dll', 'data/obs-plugins/win-capture/inject-helper32.exe',
    ]
    expect(packed(win.extraResources, windows)).toEqual(windows)
    expect(packed(win.extraResources, [
      'obs64.pdb', 'obs_studio_client.lib', 'obs-plugins/64bit/libcef.dll', 'obs-plugins/64bit/obs-browser-page.exe', 'obs-plugins/64bit/obs-browser.dll',
      'obs-plugins/64bit/locales/en-US.pak', 'obs-plugins/64bit/icudtl.dat', 'data/obs-plugins/win-capture/graphics-hook64.pdb',
      // With these, the engine could make every Vulkan game load its recorder.
      'data/obs-plugins/win-capture/obs-vulkan32.json', 'data/obs-plugins/win-capture/obs-vulkan64.json',
      'data/obs-plugins/obs-browser/locale/en-US.ini', 'obs-plugins/64bit/rtmp-services.dll', 'data/obs-plugins/rtmp-services/package.json', 'data/obs-plugins/win-dshow/obs-virtualcam-module64.dll',
    ])).toEqual([])
    const macParts = ['bin/obs64', 'Frameworks/ffmpeg', 'PlugIns/mac-capture.plugin/Contents/MacOS/mac-capture']
    const macUnused = ['obs-browser', 'rtmp-services'].map((name) => `PlugIns/${name}.plugin/Contents/MacOS/${name}`)
    expect(packed(mac.extraResources, [...macParts, ...macUnused])).toEqual(macParts)
  })

  it('packs the built app and never the whole project', () => {
    const config = createConfig({})
    expect(config.files.filter((pattern: string) => !pattern.startsWith('!'))).toEqual(['out/**'])
    // A second list would be read as "everything except", which packs sources, notes and the engine twice.
    expect([config.mac, config.win].map((system) => 'files' in system)).toEqual([false, false])
  })

  it('packs no second FFmpeg, as the engine brings one that may be shared', () => {
    expect(packageJson.dependencies).not.toHaveProperty('ffmpeg-static')
    expect(packageJson.devDependencies).toHaveProperty('ffmpeg-static')
  })

  it('leaves out only packages that are built into the interface', () => {
    const leftOut = createConfig({}).files.filter((pattern: string) => pattern.startsWith('!node_modules/')).join(' ')
    expect(leftOut).toContain('react-dom')
    // Everything outside the interface is loaded from node_modules when the app runs.
    const sources = ['src/main', 'src/preload', 'src/shared'].flatMap((folder) =>
      readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
        .filter((name) => name.endsWith('.ts'))
        .map((name) => read(join(folder, name))),
    )
    const needed = Object.keys(packageJson.dependencies).filter((name) => sources.some((text) => text.includes(`'${name}'`)))
    for (const name of needed) expect(leftOut).not.toContain(name.split('/')[0])
  })

  it('installs on Windows without administrator rights', () => {
    expect(createConfig({}).nsis).toMatchObject({ oneClick: false, perMachine: false, allowElevation: false })
    // Without this the wizard opens with a "for all users?" page.
    expect(read('resources/installer.nsh')).toMatch(/!macro customInstallMode\n\s+StrCpy \$isForceCurrentInstall "1"/)
  })

  it('adds only installer steps that electron-builder really runs', () => {
    const script = read('resources/installer.nsh').replace(/^\s*;.*$/gm, '')
    const folder = join(root, 'node_modules/app-builder-lib/templates/nsis')
    const templates = readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.ns[hi]$/.test(name))
      .map((name) => readFileSync(join(folder, name), 'utf8'))
      .join('\n')
    const steps = [...script.matchAll(/!macro (custom\w+)/g)].map(([, name]) => name!)
    expect(steps).toEqual(['customInstallMode', 'customInstall', 'customUnInstall'])
    for (const step of steps) expect(templates).toMatch(new RegExp(`!insertmacro ${step}\\b`, 'i'))
    // The nearest thing to compiling it here: everything that is opened is closed again.
    const count = (pattern: RegExp): number => script.match(pattern)?.length ?? 0
    expect(count(/!macro /g)).toBe(count(/!macroend/g))
    expect(count(/\$\{If(Not)?\}/g)).toBe(count(/\$\{EndIf\}/g))
  })

  it('takes the entry for opening at sign-in along when it is removed, but not when it is updated', () => {
    const [, removal] = /!macro customUnInstall\n([\s\S]*?)!macroend/.exec(read('resources/installer.nsh'))!
    // Electron names the entry after the app's id.
    expect(removal).toMatch(/^\s*\$\{IfNot\} \$\{isUpdated\}\n\s*DeleteRegValue HKCU "[\w\\]+\\Run" "\$\{APP_ID\}"/)
  })

  it('never publishes', () => {
    expect(createConfig({}).publish).toBeNull()
  })
})

describe('signing', () => {
  const apple = { APPLE_ID: 'a', APPLE_APP_SPECIFIC_PASSWORD: 'b', APPLE_TEAM_ID: 'c' }

  it('signs without a certificate by default, so the app still starts on Apple Silicon', () => {
    const { mac, win } = createConfig({})
    expect(mac).toMatchObject({ identity: '-', forceCodeSigning: false, notarize: false })
    expect(win.forceCodeSigning).toBe(false)
  })

  it('insists on the certificate once there is one', () => {
    expect(createConfig({ CSC_LINK: 'x' }).mac).toMatchObject({ identity: undefined, forceCodeSigning: true, notarize: false })
    expect(createConfig({ WIN_CSC_LINK: 'x' }).win.forceCodeSigning).toBe(true)
  })

  it('asks Apple to check only signed apps', () => {
    expect(createConfig({ CSC_LINK: 'x', ...apple }).mac.notarize).toBe(true)
    expect(createConfig(apple).mac.notarize).toBe(false)
    expect(createConfig({ CSC_LINK: 'x', APPLE_ID: 'a' }).mac.notarize).toBe(false)
  })

  it('allows the microphone, the camera and the engine under the hardened runtime', () => {
    const { mac } = createConfig({})
    expect(mac.hardenedRuntime).toBe(true)
    const entitlements = read(mac.entitlements)
    for (const key of ['device.audio-input', 'device.camera', 'cs.disable-library-validation', 'cs.allow-jit']) {
      expect(entitlements).toContain(`<key>com.apple.security.${key}</key>`)
    }
    expect(mac.extendInfo.NSMicrophoneUsageDescription).toContain(APP_NAME)
    expect(mac.extendInfo.NSCameraUsageDescription).toContain(APP_NAME)
  })
})

describe('checks before packing', () => {
  let project: string
  beforeEach(() => void (project = mkdtempSync(join(tmpdir(), 'clipline-pack-'))))
  afterEach(() => rmSync(project, { recursive: true, force: true }))

  const macBinary = (arch: 'arm64' | 'x64', extra = ''): Buffer => {
    const header = Buffer.alloc(32)
    header.writeUInt32LE(0xfeedfacf, 0)
    header.writeUInt32LE(arch === 'arm64' ? 0x0100000c : 0x01000007, 4)
    return Buffer.concat([header, Buffer.from(extra)])
  }
  const windowsBinary = (): Buffer => {
    const file = Buffer.alloc(256)
    file.write('MZ')
    file.writeUInt32LE(128, 0x3c)
    file.write('PE\0\0', 128)
    file.writeUInt16LE(0x8664, 132)
    return file
  }
  const put = (path: string, content: Buffer): void => {
    mkdirSync(dirname(join(project, path)), { recursive: true })
    writeFileSync(join(project, path), content)
  }
  const engine = 'obs-studio-node/obs_studio_client.0.3.21.0.node'
  const macFfmpeg = 'vendor/engine/darwin-arm64/obs-studio-node/Frameworks/ffmpeg'
  const problems = (options: object = {}): string[] =>
    findProblems({ root: project, platform: 'darwin', arch: 'arm64', env: {}, forSharing: true, ...options })

  it('accepts matching files on both systems', () => {
    put(`vendor/engine/darwin-arm64/${engine}`, macBinary('arm64'))
    put(macFfmpeg, macBinary('arm64'))
    expect(problems()).toEqual([])
    put(`vendor/engine/win32-x64/${engine}`, windowsBinary())
    put('vendor/engine/win32-x64/obs-studio-node/ffmpeg.exe', windowsBinary())
    expect(problems({ platform: 'win32', arch: 'x64' })).toEqual([])
  })

  it('stops when the engine is missing, unless this is a test build', () => {
    expect(problems()).toEqual([expect.stringMatching(/engine is missing.*npm run engine:fetch/), expect.stringMatching(/FFmpeg is missing.*npm run engine:fetch/)])
    expect(problems({ env: { CLIPLINE_ALLOW_NO_ENGINE: '1' } })).toEqual([])
  })

  it('accepts one Mac file that holds a copy for each processor', () => {
    const both = Buffer.alloc(64)
    both.writeUInt32BE(0xcafebabe, 0)
    both.writeUInt32BE(2, 4)
    both.writeUInt32BE(0x01000007, 8)
    both.writeUInt32BE(0x0100000c, 28)
    put(`vendor/engine/darwin-arm64/${engine}`, macBinary('arm64'))
    put(macFfmpeg, both)
    expect(problems()).toEqual([])
  })

  it('stops when something was made for another kind of computer', () => {
    put(`vendor/engine/darwin-arm64/${engine}`, macBinary('x64'))
    put(macFfmpeg, windowsBinary())
    expect(problems()).toEqual([
      expect.stringContaining('The recording engine is for darwin-x64, but this build is for darwin-arm64'),
      expect.stringContaining('FFmpeg is for win32-x64'),
    ])
  })

  it('does not let a build of FFmpeg that may not be shared into an installer', () => {
    put(`vendor/engine/darwin-arm64/${engine}`, macBinary('arm64'))
    put(macFfmpeg, macBinary('arm64', '--enable-gpl --enable-nonfree'))
    expect(problems()).toEqual([expect.stringContaining('--enable-nonfree')])
    expect(problems({ forSharing: false })).toEqual([])
    expect(problems({ env: { CLIPLINE_ALLOW_NONFREE_FFMPEG: '1' } })).toEqual([])
  })
})

describe('icons', () => {
  it('has every size Windows asks for', () => {
    const ico = readFileSync(join(root, createConfig({}).win.icon))
    const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, index) => ico[6 + index * 16] || 256)
    expect(sizes).toEqual([16, 24, 32, 48, 64, 128, 256])
  })

  it('has a Mac icon and a 1024 pixel picture', () => {
    expect(readFileSync(join(root, createConfig({}).mac.icon)).toString('latin1', 0, 4)).toBe('icns')
    const png = readFileSync(join(root, 'resources/icon.png'))
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1024, 1024])
  })
})

describe('licences and guides', () => {
  it('ships the complete, unchanged GPL', () => {
    const text = read('LICENSE').replaceAll('\r\n', '\n')
    // Checksum of https://www.gnu.org/licenses/gpl-3.0.txt
    expect(createHash('sha256').update(text).digest('hex')).toBe('3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986')
    expect(createConfig({}).extraResources).toContainEqual({ from: 'LICENSE', to: 'LICENSE.txt' })
  })

  it('names the versions that are really used', () => {
    const notices = read('THIRD-PARTY-NOTICES.md')
    const { dependencies, devDependencies } = packageJson
    for (const version of [...Object.values(dependencies), devDependencies.electron]) expect(notices).toContain(`| ${version} |`)
  })

  it('tells the owner exactly the addresses the app uses for signing in to Discord', () => {
    const guide = read('docs/discord-app-setup.md')
    const listed = guide.match(/^\s*http:\/\/\S+$/gm)?.map((line) => line.trim())
    expect(listed).toEqual(OAUTH_PORTS.map((port) => `http://127.0.0.1:${port}${OAUTH_PATH}`))
  })
})

describe('build workflow', () => {
  const workflows = readdirSync(join(root, '.github/workflows')).map((name) => read(`.github/workflows/${name}`))

  it('runs only fixed versions of other people’s actions', () => {
    const used = workflows.flatMap((text) => text.match(/uses: \S+/g) ?? [])
    expect(used.length).toBeGreaterThan(0)
    for (const action of used) expect(action).toMatch(/@[0-9a-f]{40}$/)
  })

  it('may read the code and nothing else', () => {
    for (const text of workflows) {
      expect(text).toMatch(/^permissions:\n {2}contents: read$/m)
      expect(text).not.toMatch(/: write\b/)
    }
  })
})
