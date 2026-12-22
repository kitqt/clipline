// Checks the recording engine on this computer without the rest of the app: npm run engine:test
// Shows a moving picture with a quiet tone, saves the last 10 seconds of the main display, and measures the file.
const { app, BrowserWindow, shell, systemPreferences } = require('electron')
const { spawnSync } = require('node:child_process')
const { existsSync, mkdirSync, rmSync, statSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')

const SECONDS = 10
const root = resolve(__dirname, '..')
const work = join(root, 'out', 'engine-test')
const clips = join(work, 'clips')
const mac = process.platform === 'darwin'
const engineDir = join(root, 'vendor', 'engine', `${process.platform}-${process.arch}`)
const wait = (ms) => new Promise((done) => setTimeout(done, ms))

/** The engine code is TypeScript, so build just that part. */
async function buildEngine() {
  const { build } = await import('vite')
  await build({
    configFile: false,
    root,
    logLevel: 'error',
    resolve: { alias: { '@shared': join(root, 'src', 'shared') } },
    // The app's own build turns this import into a path. Here the path is passed in instead.
    plugins: [{ name: 'host-path', enforce: 'pre', resolveId: (id) => (id.endsWith('?modulePath') ? '\0host' : null), load: (id) => (id === '\0host' ? 'export default ""' : null) }],
    build: {
      ssr: true, outDir: join(work, 'code'), emptyOutDir: true, minify: false,
      rollupOptions: {
        external: ['electron'],
        input: { engine: join(root, 'src/main/engine/obs/index.ts'), host: join(root, 'src/main/engine/obs/host.ts'), quality: join(root, 'src/shared/bitrate.ts'), defaults: join(root, 'src/shared/defaults.ts') },
        output: { format: 'es', entryFileNames: '[name].mjs', chunkFileNames: '[name]-[hash].mjs' },
      },
    },
  })
  const load = (name) => import(pathToFileURL(join(work, 'code', `${name}.mjs`)).href)
  return { ...(await load('engine')), ...(await load('quality')), ...(await load('defaults')) }
}

const PAGE = `<body style="margin:0;background:#111;color:#fff;font:600 40px sans-serif;display:grid;place-items:center;height:100vh">
<div id="n"></div><script>const c=new AudioContext(),o=c.createOscillator(),g=c.createGain();g.gain.value=.03;o.connect(g).connect(c.destination);o.start();
(function f(t){n.textContent='Engine test '+((t||0)/1000).toFixed(1);document.body.style.background='hsl('+(t||0)/20%360+' 60% 35%)';requestAnimationFrame(f)})()</script>`

function measure(file) {
  const ffmpeg = join(engineDir, 'obs-studio-node', ...(mac ? ['Frameworks', 'ffmpeg'] : ['ffmpeg.exe']))
  const { stderr } = spawnSync(ffmpeg, ['-hide_banner', '-i', file, '-vf', 'blackdetect=d=1:pix_th=0.05,mpdecimate', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' })
  const number = (pattern) => Number(pattern.exec(stderr)?.[1] ?? NaN)
  const [, hours, minutes, seconds] = /Duration: (\d+):(\d+):([\d.]+)/.exec(stderr) ?? [0, 0, 0, 0]
  return {
    length: Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds),
    black: [...stderr.matchAll(/black_duration:([\d.]+)/g)].reduce((sum, [, length]) => sum + Number(length), 0),
    pictures: Number([...stderr.matchAll(/frame=\s*(\d+)/g)].at(-1)?.[1] ?? 0),
    loudest: number(/max_volume: (-?[\d.]+) dB/),
    megabytes: statSync(file).size / 1024 / 1024,
  }
}

async function main() {
  if (!existsSync(join(engineDir, 'obs-studio-node'))) throw new Error('The engine is not here yet. Run "npm run engine:fetch" first.')
  if (mac && systemPreferences.getMediaAccessStatus('screen') !== 'granted') {
    throw new Error('macOS does not let this program see the screen. Allow it in System Settings, Privacy & Security, Screen & System Audio Recording, then try again.')
  }
  console.log('Preparing ...')
  rmSync(work, { recursive: true, force: true })
  mkdirSync(clips, { recursive: true })
  const { createObsEngine, clipQuality, defaultSettings, defaultAudio } = await buildEngine()
  const engine = createObsEngine({
    engineDir, dataDir: join(work, 'data'), hostPath: join(work, 'code', 'host.mjs'),
    log: (part, message, detail) => console.log(`  [${part}] ${message}`, detail ?? ''),
  })
  const window = new BrowserWindow({ width: 900, height: 500, alwaysOnTop: true, title: 'Engine test', webPreferences: { autoplayPolicy: 'no-user-gesture-required' } })
  await window.loadURL(`data:text/html,${encodeURIComponent(PAGE)}`)
  try {
    const settings = { ...defaultSettings(process.platform, clips), clipLengthSec: SECONDS }
    const audio = defaultAudio()
    const layer = { id: 'l', name: 'Screen', source: { kind: 'display', displayId: 'primary' }, rect: { x: 0, y: 0, width: 1920, height: 1080 }, visible: true, locked: true }
    const { encoder } = await engine.start({
      quality: clipQuality(settings), recordingQuality: null, recordingFormat: settings.recordingFormat,
      encoder: settings.video.encoder, effort: settings.video.effort, showCursor: true, transition: settings.sceneTransition,
      clipLengthSec: SECONDS, saveFolder: clips,
      scenes: { activeSceneId: 's', scenes: [{ id: 's', name: 'Test', hotkey: null, layers: [layer] }] },
      // The microphone stays off: this test is about the screen and the computer's own sound.
      audio: { system: audio.system, mic: { ...audio.mic, muted: true } },
    })
    console.log(`Engine started. Video encoder: ${encoder}`)
    await engine.startBuffer()
    console.log(`Recording ${SECONDS} seconds ...`)
    await wait((SECONDS + 2) * 1000)
    const file = await engine.saveBuffer()
    await engine.stopBuffer()
    const { length, black, pictures, loudest, megabytes } = measure(file)
    const checks = [
      ['Length', Math.abs(length - SECONDS) < 2, `${length.toFixed(1)} s`],
      ['Size', megabytes < 20, `${megabytes.toFixed(1)} MB, Discord takes 20 MB`],
      ['Picture', black < 1, black < 1 ? 'your screen is visible' : `black for ${black.toFixed(1)} s`],
      ['Movement', pictures > length * 20, `${(pictures / length).toFixed(0)} new pictures a second`],
      ['Sound', loudest > -60, loudest > -60 ? `loudest at ${loudest} dB` : 'silent'],
    ]
    console.log('')
    for (const [name, good, detail] of checks) console.log(`  ${good ? 'OK     ' : 'PROBLEM'}  ${name}: ${detail}`)
    console.log(`\nThe video: ${file}`)
    if (!process.env.CI) shell.showItemInFolder(file)
    return checks.every(([, good]) => good)
  } finally {
    window.destroy()
    await engine.stop()
  }
}

app.on('window-all-closed', () => undefined)
app.whenReady().then(main).then(
  (good) => {
    console.log(good ? '\nThe engine works on this computer.' : '\nSomething is not right. Please send the lines above.')
    app.exit(good ? 0 : 1)
  },
  (error) => {
    console.error(`\nThe test could not finish: ${error?.stack ?? error}`)
    app.exit(1)
  },
)
