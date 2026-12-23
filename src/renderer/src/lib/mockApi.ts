// Stand-in for the main process, used by `npm run ui` and never in the real app.
// Start in a particular state with query parameters: ?page=library&setup=1&empty=1&many=1&clipping=0&recording=1&engine=missing&platform=win32&screen=denied&blocked=1
// &discord=0|none|unknown|many|choose|problem|blocked|revoked|moved&failed=no_channel&queue=1&step=discord&hevc=1&advanced=1&theme=light&accent=violet&paused=1&warn=disk_low,struggling,mic_silent&fps=0&black=1&mic=granted&camera=denied&memory=8
import type { Bridge, EventChannel, EventMap, InvokeChannel, InvokeMap, Reply } from '@shared/ipc'
import { AppError } from '@shared/errors'
import { defaultAudio, defaultSettings } from '@shared/defaults'
import { canPost, openServers } from '@shared/discord'
import type {
  Accent, AudioSettings, CaptureOptions, CaptureWarning, Clip, ClipUpload, Collection, DiscordConnection, DiscordServer, EngineStatus, Platform, SceneCollection,
  Settings, Theme, UploadsState, UploadState,
} from '@shared/types'

const query = new URLSearchParams(location.search)
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
const MIN = 60_000

function upload(state: UploadState, extra: Partial<ClipUpload> = {}): ClipUpload {
  return { state, progress: 0, error: null, messageUrl: null, uploadedAt: null, server: null, ...extra }
}

const platform = (query.get('platform') as Platform) ?? 'darwin'
const WINDOWS = platform === 'win32'
/** ?blocked=1: the privacy switch in Windows is off, so there is no microphone or camera */
const BLOCKED = query.has('blocked')
/** Where clips are kept by default, written the way each system writes it */
const FOLDER = WINDOWS ? 'C:\\Users\\Sam\\Videos\\Clipline' : '/Users/me/Movies/Clipline'

/** Which program each sample was saved in */
const APPS: Record<number, string> = {
  1: 'Skyline Assault', 2: 'Skyline Assault', 3: 'Turbo League', 4: 'Coastline Racing', 5: 'Embers of Athra', 6: 'Embers of Athra', 7: 'Blockworld', 9: 'Turbo League',
}

/** ?many=1: a library that has been in use for months; ?many=5000: that many clips */
function manyClips(): Clip[] {
  const base = sampleClips().filter((clip) => !clip.fileMissing)
  const wanted = Number(query.get('many'))
  return Array.from({ length: wanted > 1 ? wanted : 240 }, (_, index) => {
    const from = base[(index * 5) % base.length]!
    const createdAt = Date.now() - index * (index % 7 ? 47 * MIN : 19 * 60 * MIN) - 3 * MIN
    return { ...from, id: `clip-${index + 1000}`, createdAt, favourite: index % 9 === 2, upload: index % 3 ? upload('none') : from.upload.state === 'uploading' ? upload('uploaded') : from.upload }
  }).sort((a, b) => b.createdAt - a.createdAt)
}

function sampleClips(): Clip[] {
  const now = Date.now()
  const make = (id: number, title: string, ago: number, seconds: number, mb: number, up: ClipUpload, extra: Partial<Clip> = {}): Clip => ({
    id: `clip-${id}`, kind: 'clip', title, filePath: `${FOLDER}${WINDOWS ? '\\' : '/'}clip-${id}.mp4`, hasThumbnail: true,
    createdAt: now - ago, durationMs: seconds * 1000, sizeBytes: Math.round(mb * 1024 * 1024), width: 1920, height: 1080,
    fps: 60, codec: 'h264', audioTracks: 1, app: APPS[id] ?? null, markers: [], collectionIds: [], black: false,
    favourite: false, sourceClipId: null, upload: up, fileMissing: false, ...extra,
  })
  const url = 'https://discord.com/channels/1/2/3'
  const server = { id: SQUAD.id, name: SQUAD.name }
  return [
    make(1, 'Triple kill on the bridge', 0.4 * MIN, 30, 17.9, upload('uploaded', { messageUrl: url, uploadedAt: now - 0.1 * MIN, server })),
    make(2, 'Overtime clutch', 9 * MIN, 30, 18.2, upload('uploaded', { messageUrl: url, uploadedAt: now - 8 * MIN, server }), { favourite: true }),
    make(3, 'That impossible save', 47 * MIN, 60, 41, upload('too_big')),
    make(4, 'Last lap overtake', 210 * MIN, 30, 18.8, upload('none')),
    make(6, 'Boss fight ending', 25.8 * 60 * MIN, 22, 13.4, upload('uploaded', { messageUrl: url, uploadedAt: now - 25 * 60 * MIN }), { kind: 'trim', sourceClipId: 'clip-5', favourite: true, collectionIds: ['col-1', 'col-2'] }),
    make(8.5, 'Finish line', 27 * 60 * MIN, 0, 2.1, upload('none'), { kind: 'screenshot', durationMs: 0, fps: 0, codec: '', audioTracks: 0, app: 'Coastline Racing', filePath: `${FOLDER}/shot.png` }),
    make(5, 'Boss fight, second try', 26 * 60 * MIN, 1284, 812, upload('none'), { kind: 'recording', audioTracks: 3, markers: [184_000, 611_500, 1_020_000], collectionIds: ['col-2'] }),
    make(7, 'My mountain base', 28 * 60 * MIN, 30, 18.1, upload('none')),
    make(8, 'Launch glitch', 75 * 60 * MIN, 15, 17.2, upload('none'), { fileMissing: true, hasThumbnail: false }),
    make(9, 'Off the backboard', 98 * 60 * MIN, 30, 18.4, upload('none')),
  ]
}

/* ---------- Discord ---------- */

const SQUAD: DiscordServer = { id: '1', name: 'Friday Night Squad', channel: 'clips', channelUrl: 'https://discord.com/channels/1/2', problem: null }
const RUNNERS: DiscordServer = { id: '5', name: 'Valley Runners', channel: 'best-moments', channelUrl: 'https://discord.com/channels/5/6', problem: null }
const RAIDERS: DiscordServer = { id: '8', name: 'Old School Raiders', channel: 'media', channelUrl: null, problem: 'no_channel' }

/** Signed in with Discord, as ?discord= says */
function sampleConnection(): DiscordConnection | null {
  const kind = query.get('discord') ?? (query.has('setup') ? '0' : '')
  const make = (servers: DiscordServer[], mainId: string | null = servers[0]?.id ?? null, status: DiscordConnection['status'] = 'ok'): DiscordConnection => ({ name: 'Robin', status, connectedAt: Date.now(), servers, mainId })
  switch (query.get('configured') === '0' ? '0' : kind) {
    case '0': return null
    case 'none': return make([])
    case 'unknown': return { ...make([]), name: '' }
    case 'many': return make([SQUAD, RAIDERS, RUNNERS])
    case 'choose': return make([SQUAD, RAIDERS, RUNNERS], null)
    case 'problem': return make([{ ...SQUAD, channelUrl: null, problem: 'no_channel' }])
    case 'blocked': return make([{ ...SQUAD, problem: 'not_allowed' }])
    case 'revoked': return make([SQUAD], SQUAD.id, 'revoked')
    case 'moved': return { ...make([], null, 'moved'), name: '' }
    default: return make([SQUAD])
  }
}

type Devices = Omit<CaptureOptions, 'gameCapture' | 'systemAudio'>
const MAC_DEVICES: Devices = {
  displays: [
    { id: 'd1', name: 'Built-in display', width: 2560, height: 1664, primary: true },
    { id: 'd2', name: 'Studio Display', width: 5120, height: 2880, primary: false },
  ],
  windows: [
    { id: 'w1', title: 'Minecraft 1.21', app: 'Minecraft' },
    { id: 'w2', title: 'general | Friday night squad', app: 'Discord' },
  ],
  cameras: [{ id: 'cam-1', name: 'FaceTime HD Camera' }],
  microphones: [{ id: 'mic-1', name: 'MacBook Air Microphone' }, { id: 'mic-2', name: 'Yeti Stereo Microphone' }],
  audioOutputs: [{ id: 'out-1', name: 'MacBook Air Speakers' }],
  audioApps: [{ id: 'com.hnc.Discord', name: 'Discord' }, { id: 'com.mojang.minecraft', name: 'Minecraft' }, { id: 'com.spotify.client', name: 'Spotify' }],
  encoders: [
    { id: 'vt-h264', name: 'Apple hardware', codec: 'h264', hardware: true },
    { id: 'vt-hevc', name: 'Apple hardware', codec: 'hevc', hardware: true },
    { id: 'x264', name: 'Processor', codec: 'h264', hardware: false },
  ],
}
/** As the engine reports them there: apps by their file, and the kind of device before its maker. */
const WINDOWS_DEVICES: Devices = {
  displays: [
    { id: 'd1', name: 'DELL S2721DGF', width: 2560, height: 1440, primary: true },
    { id: 'd2', name: 'LG ULTRAGEAR', width: 1920, height: 1080, primary: false },
  ],
  windows: [
    { id: 'Minecraft 1.21:GLFW30:javaw.exe', title: 'Minecraft 1.21', app: 'javaw' },
    { id: 'general | Friday night squad - Discord:Chrome_WidgetWin_1:Discord.exe', title: 'general | Friday night squad - Discord', app: 'Discord' },
  ],
  cameras: [{ id: 'cam-1', name: 'HD Pro Webcam C920' }],
  microphones: [{ id: 'mic-1', name: 'Microphone (Realtek(R) Audio)' }, { id: 'mic-2', name: 'Microphone (Yeti Stereo Microphone)' }],
  audioOutputs: [{ id: 'out-1', name: 'Speakers (Realtek(R) Audio)' }, { id: 'out-2', name: 'Headphones (HyperX Cloud II)' }],
  audioApps: [{ id: 'Discord.exe', name: 'Discord' }, { id: 'javaw.exe', name: 'javaw' }, { id: 'Spotify.exe', name: 'Spotify' }],
  encoders: [
    { id: 'nvenc-h264', name: 'NVIDIA graphics card', codec: 'h264', hardware: true },
    { id: 'nvenc-hevc', name: 'NVIDIA graphics card', codec: 'hevc', hardware: true },
    { id: 'nvenc-av1', name: 'NVIDIA graphics card', codec: 'av1', hardware: true },
    { id: 'x264', name: 'Processor', codec: 'h264', hardware: false },
  ],
}

/** `windows=0` has none open, `windows=many` more than the picker shows at first */
function devices(): Devices {
  const all = WINDOWS ? WINDOWS_DEVICES : MAC_DEVICES
  const more = ['Spotify Premium', 'Clip guide – Google Chrome', 'Screenshots', 'VALORANT', 'A very long window title that nobody could ever fit into one line'].map((title) =>
    WINDOWS ? { id: `${title}:Window:${title.split(' ')[0]}.exe`, title, app: title.split(' ')[0]! } : { id: `w ${title}`, title, app: title.split(' ').at(-1)! })
  const windows = query.get('windows')
  return { ...all, windows: windows === '0' ? [] : windows === 'many' ? [...all.windows, ...more] : all.windows }
}
/** Something like a screen, in another colour each time */
const samplePicture = (index: number): string =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="hsl(${200 + index * 47} 38% 24%)"/><rect x="24" y="22" width="190" height="112" rx="6" fill="hsl(${200 + index * 47} 40% 40%)"/><rect x="150" y="62" width="146" height="92" rx="6" fill="hsl(${230 + index * 47} 45% 58%)"/></svg>`)}`

export function createMockBridge(): Bridge {
  const listeners = new Map<string, Set<(payload: never) => void>>()
  const emit = <C extends EventChannel>(channel: C, payload: EventMap[C]): void =>
    listeners.get(channel)?.forEach((listener) => listener(structuredClone(payload) as never))

  const fresh = (): Settings => defaultSettings(platform, FOLDER)
  let settings: Settings = {
    ...fresh(),
    setupComplete: query.get('setup') !== '1', autoUpload: query.get('setup') !== '1' && (query.has('auto') || query.has('paused')), advanced: query.has('advanced'),
    theme: (query.get('theme') as Theme) ?? 'dark', accent: (query.get('accent') as Accent) ?? 'glacier',
  }
  let engine: EngineStatus = {
    state: (query.get('engine') as EngineStatus['state']) ?? 'ready', error: null,
    clipping: query.get('clipping') !== '0' && !query.has('engine') && !query.has('screen'), bufferStartedAt: Date.now() - 64_000,
    recording: false, recordingStartedAt: null, encoder: WINDOWS ? 'NVIDIA graphics card (H.264)' : 'Apple hardware (H.264)', isFake: false,
    output: { width: 1920, height: 1080, fps: 60, codec: 'h264', videoKbps: 4900 }, markers: 0,
    warnings: (query.get('warn')?.split(',') ?? []) as CaptureWarning[],
  }
  if (query.has('recording')) Object.assign(engine, { recording: true, recordingStartedAt: Date.now() - 754_000, markers: 2 })
  if (!engine.clipping) engine.bufferStartedAt = null
  if (engine.state === 'crashed') engine.error = 'The recorder stopped several times in a row.'
  let discord = sampleConnection()
  const setDiscord = (next: DiscordConnection | null): void => {
    discord = next
    emit('discord:changed', discord)
  }
  /** The bot was added in the browser, so the next check finds a server */
  let added = false
  const step = query.get('step')
  if (step) localStorage.setItem('setup.step', step)
  let clips = query.has('setup') || query.get('empty') === '1' ? [] : query.has('many') ? manyClips() : sampleClips()
  if (!discord) {
    settings.autoUpload = false
    clips = clips.map(clip => ({ ...clip, upload: upload('none') }))
  }
  if (query.has('hevc')) clips = clips.map((clip) => (clip.kind === 'screenshot' ? clip : { ...clip, codec: 'hevc' }))
  if (query.has('black') && clips[0]) clips[0].black = true
  if (!query.has('edgeCases') && !query.has('many')) clips = clips.filter(c => !['clip-8', 'clip-9'].includes(c.id))
  const { id, name } = discord?.servers.find(({ problem }) => problem) ?? SQUAD
  if (query.has('queue') && clips[0]) clips[0].upload = upload('uploading', { progress: 0.42, server: { id, name } })
  if (query.has('failed') && clips[0]) clips[0].upload = upload('failed', { error: query.get('failed') as ClipUpload['error'], server: { id, name } })
  let collections: Collection[] = query.has('setup') || query.get('empty') === '1' ? [] : [
    { id: 'col-1', name: 'Best of December', createdAt: Date.now() - 9e8 }, { id: 'col-2', name: 'Boss fights', createdAt: Date.now() - 6e8 },
  ]
  let uploads: UploadsState = { paused: query.has('paused') }
  /** Deleted a moment ago, by undo id */
  const deleted = new Map<string, Clip[]>()
  let scenes: SceneCollection = {
    activeSceneId: 'scene-1',
    scenes: [
      { id: 'scene-1', name: 'Gameplay', hotkey: null, layers: [
        { id: 'l1', name: 'Webcam', source: { kind: 'webcam', deviceId: 'cam-1' }, rect: { x: 1400, y: 740, width: 480, height: 300 }, visible: query.has('webcam'), locked: false },
        { id: 'l2', name: 'Main display', source: { kind: 'display', displayId: 'primary' }, rect: { x: 0, y: 0, width: 1920, height: 1080 }, visible: true, locked: true },
      ] },
      { id: 'scene-2', name: 'Be right back', hotkey: 'Alt+F8', layers: [
        { id: 'l3', name: 'Message', source: { kind: 'text', text: 'Back in a minute', color: '#FFFFFF', fontSize: 120 }, rect: { x: 460, y: 460, width: 1000, height: 160 }, visible: true, locked: false },
      ] },
    ],
  }
  if (query.has('quick')) {
    const { displays, windows } = devices()
    scenes.quick = query.get('quick') === 'window'
      ? { name: windows[1]!.title, source: { kind: 'window', windowId: windows[1]!.id } }
      : { name: 'Whole screen', source: { kind: 'display', displayId: query.get('quick') === 'other' ? displays[1]!.id : 'primary' } }
  }
  // Without the webcam everything in the scene needs screen access.
  if (query.has('screen')) scenes.scenes[0]!.layers.shift()
  let audio: AudioSettings = defaultAudio()
  audio.mic.volume = 0.8
  // Windows never asks: the microphone and camera work unless someone switched them off.
  let permissions = (WINDOWS
    ? { screen: 'not_needed', microphone: BLOCKED ? 'denied' : 'granted', camera: BLOCKED ? 'denied' : 'granted' }
    : { screen: query.get('screen') ?? (settings.setupComplete ? 'granted' : 'not_asked'), microphone: query.get('mic') ?? 'granted', camera: query.get('camera') ?? 'not_asked' }) as ReturnType<InvokeMap['permissions:get']>
  let connecting: ((error: AppError) => void) | null = null

  const setEngine = (patch: Partial<EngineStatus>): EngineStatus => {
    engine = { ...engine, ...patch }
    emit('engine:status', engine)
    return engine
  }
  const putClip = (id: string, patch: Partial<Clip>): Clip => {
    const old = clips.find((clip) => clip.id === id)
    if (!old) throw new AppError('not_found', 'That clip is no longer in the library.')
    const next = { ...old, ...patch }
    clips = clips.map((clip) => (clip.id === id ? next : clip))
    emit('library:upserted', next)
    return next
  }
  const addClip = (clip: Clip): Clip => {
    clips = [clip, ...clips]
    emit('library:upserted', clip)
    return clip
  }
  /** Posting to a server, or to the one that is meant without a word about it */
  const runUpload = async (id: string, serverId?: string): Promise<void> => {
    const open = openServers(discord)
    const to = open.find((item) => item.id === serverId) ?? open.find((item) => item.id === discord?.mainId) ?? open[0]
    const server = to ? { id: to.id, name: to.name } : null
    for (let p = 0; p <= 1; p += 0.1) {
      if (clips.find((clip) => clip.id === id)?.upload.state !== 'uploading') return
      putClip(id, { upload: upload('uploading', { progress: p, server }) })
      await wait(180)
    }
    putClip(id, { upload: upload('uploaded', { messageUrl: 'https://discord.com/channels/1/2/3', uploadedAt: Date.now(), server }) })
  }
  const runJob = async (jobId: string): Promise<void> => {
    for (let progress = 0; progress <= 1.001; progress += 0.05) {
      if (cancelled.delete(jobId)) throw new AppError('cancelled', 'Cancelled.')
      emit('edit:progress', { jobId, progress: Math.min(1, progress) })
      await wait(120)
    }
  }
  const cancelled = new Set<string>()
  const putCollections = (next: Collection[]): void => {
    collections = next
    emit('collections:changed', collections)
  }
  const newClip = (kind: Clip['kind'], seconds: number): Clip => ({
    ...(sampleClips()[1] as Clip), id: `clip-${Date.now()}`, kind, title: 'New clip', createdAt: Date.now(), durationMs: seconds * 1000,
    favourite: false, upload: upload('none'),
  })

  const slow = query.get('warn')?.includes('struggling')
  setInterval(() => emit('engine:stats', {
    fps: slow ? 41 : 60, cpuPercent: (slow ? 71 : 6) + Math.random() * 3, memoryMb: 512 + Math.random() * 20, renderLostPercent: slow ? 12.4 : 0.02,
    encodeLostPercent: slow ? 4.1 : 0, diskFreeBytes: query.get('warn')?.includes('disk_low') ? 3.1e9 : 412e9,
  }), 2000)
  setInterval(() => emit('audio:levels', { system: 0.5 + Math.random() * 0.3, mic: Math.random() * 0.65 }), 100)

  const handlers: { [C in InvokeChannel]: (...args: Parameters<InvokeMap[C]>) => ReturnType<InvokeMap[C]> | Promise<ReturnType<InvokeMap[C]>> } = {
    'app:info': () => ({ name: 'Clipline', version: '0.5.1', platform, discordConfigured: query.get('configured') !== '0', memoryBytes: Number(query.get('memory') ?? 16) * 1024 ** 3 }),
    'app:firstPlace': () => null,
    'app:openLogs': () => undefined,
    'app:saveReport': async () => (await wait(400), `${FOLDER}/Clipline report.txt`),
    'settings:get': () => settings,
    'settings:defaults': fresh,
    'settings:backups': () => [2, 26, 74, 200].map((hours) => ({ id: `b${hours}`, createdAt: Date.now() - hours * 60 * MIN })),
    'settings:restore': async () => (await wait(400), settings),
    'settings:exportFile': async () => (await wait(200), `${FOLDER}/Clipline settings.json`),
    'settings:importFile': async () => (await wait(200), settings),
    'settings:backUp': () => undefined,
    'settings:update': (patch) => {
      settings = { ...settings, ...patch, hotkeys: { ...settings.hotkeys, ...patch.hotkeys }, video: { ...settings.video, ...patch.video } }
      emit('settings:changed', settings)
      return settings
    },
    'settings:chooseFolder': async () => (await wait(200), WINDOWS ? 'D:\\Clips' : '/Users/me/Desktop/Clips'),
    'hotkeys:check': (key) => (key === 'Alt+F4' ? { ok: false, reason: 'Another app is already using this shortcut.' } : { ok: true, reason: null }),
    'hotkeys:pause': () => undefined,
    'permissions:get': () => permissions,
    'permissions:request': async (kind) => (await wait(500), (permissions = { ...permissions, [kind]: 'granted' })),
    'permissions:openSystemSettings': () => undefined,
    'engine:status': () => engine,
    'engine:restart': async () => (setEngine({ state: 'starting', error: null }), await wait(900), setEngine({ state: 'ready' })),
    'engine:setClipping': async (on) => {
      await wait(250)
      if (on && permissions.screen !== 'granted' && permissions.screen !== 'not_needed') throw new AppError('no_screen_access', 'Clipline is not allowed to see your screen, so clips would be black.')
      return setEngine({ clipping: on, bufferStartedAt: on ? Date.now() : null })
    },
    'engine:screenshot': async () => (await wait(200), addClip({ ...newClip('screenshot', 0), title: 'Screenshot', fps: 0, codec: '', audioTracks: 0 })),
    'engine:addMarker': () => {
      if (!engine.recording) throw new AppError('not_recording', 'Start a recording first, then mark moments in it.')
      return setEngine({ markers: engine.markers + 1 }).markers
    },
    'engine:saveClip': async (lastSec) => {
      if (!engine.clipping) throw new AppError('clipping_off', 'Turn clipping on first, then save a clip.')
      await wait(500)
      const clip = addClip(newClip('clip', lastSec ?? settings.clipLengthSec))
      emit('toast', { tone: 'success', message: 'Clip saved.', clipId: clip.id })
      if (settings.autoUpload && !uploads.paused && canPost(discord)) {
        putClip(clip.id, { upload: upload('uploading') })
        void runUpload(clip.id)
      }
      return clip
    },
    'engine:setRecording': async (on) => {
      await wait(250)
      const startedAt = engine.recordingStartedAt
      setEngine({ recording: on, recordingStartedAt: on ? Date.now() : null, markers: 0 })
      return on || !startedAt ? null : addClip(newClip('recording', (Date.now() - startedAt) / 1000))
    },
    'engine:thumbnails': async () => {
      await wait(350)
      const { displays, windows } = devices()
      return Object.fromEntries([...displays, ...windows].map(({ id }, index) => [id, samplePicture(index)]))
    },
    'engine:captureOptions': async () => (await wait(200), {
      ...devices(),
      gameCapture: WINDOWS, systemAudio: true,
    }),
    'scenes:get': () => scenes,
    'scenes:save': (next) => ((scenes = next), emit('scenes:changed', scenes), scenes),
    'scenes:activate': (id) => ((scenes = { ...scenes, activeSceneId: id, quick: null }), emit('scenes:changed', scenes), scenes),
    'scenes:showSource': (quick) => ((scenes = { ...scenes, quick }), emit('scenes:changed', scenes), scenes),
    'scenes:chooseImage': async () => (await wait(200), WINDOWS ? 'C:\\Users\\Sam\\Pictures\\logo.png' : '/Users/me/Pictures/logo.png'),
    'audio:get': () => audio,
    'audio:set': (next) => ((audio = next), emit('audio:changed', audio), audio),
    'preview:show': () => undefined,
    'preview:hide': () => undefined,
    'library:list': () => clips,
    'library:rename': (id, title) => putClip(id, { title }),
    'library:setFavourite': (ids, favourite) => ids.forEach((id) => putClip(id, { favourite })),
    'library:setMarkers': (id, markers) => putClip(id, { markers }),
    'library:trash': (ids) => {
      const undoId = `undo-${Date.now()}`
      deleted.set(undoId, clips.filter((clip) => ids.includes(clip.id)))
      clips = clips.filter((clip) => !ids.includes(clip.id))
      ids.forEach((id) => emit('library:removed', { id }))
      return undoId
    },
    'library:undoTrash': (undoId) => {
      const back = deleted.get(undoId)
      if (!back) throw new AppError('too_late', 'It is too late to undo this here. Look in the Trash.')
      deleted.delete(undoId)
      back.forEach(addClip)
    },
    'library:openFile': () => undefined,
    'library:copyFiles': async () => void (await wait(150)),
    'library:dragFiles': () => undefined,
    'library:import': async () => (await wait(600), [addClip({ ...newClip('import', 48), title: 'Imported video', app: null })]),
    'library:rescan': async () => (await wait(600), 0),
    'library:locate': async (id) => (await wait(300), putClip(id, { fileMissing: false, hasThumbnail: true })),
    'library:storage': () => {
      const bytes = (list: Clip[]): number => list.reduce((sum, clip) => sum + clip.sizeBytes, 0)
      return {
        folder: settings.saveFolder, clipBytes: bytes(clips), clipCount: clips.length,
        protectedBytes: bytes(clips.filter((clip) => clip.favourite || clip.collectionIds.length)), diskFreeBytes: 412e9, diskTotalBytes: 994e9,
      }
    },
    'library:saveFrame': async (id) => (await wait(300), addClip({ ...newClip('screenshot', 0), title: `${clips.find((clip) => clip.id === id)?.title} (picture)`, fps: 0, codec: '', audioTracks: 0 })),
    'library:copyFrame': async () => void (await wait(150)),
    'collections:list': () => collections,
    'collections:create': (name) => {
      const made = { id: `col-${Date.now()}`, name, createdAt: Date.now() }
      putCollections([...collections, made])
      return made
    },
    'collections:rename': (id, name) => {
      putCollections(collections.map((item) => (item.id === id ? { ...item, name } : item)))
      return collections.find((item) => item.id === id)!
    },
    'collections:remove': (id) => {
      putCollections(collections.filter((item) => item.id !== id))
      clips.filter((clip) => clip.collectionIds.includes(id)).forEach((clip) => putClip(clip.id, { collectionIds: clip.collectionIds.filter((other) => other !== id) }))
    },
    'collections:put': (id, clipIds, included) => clipIds.forEach((clipId) => {
      const others = clips.find((clip) => clip.id === clipId)!.collectionIds.filter((other) => other !== id)
      putClip(clipId, { collectionIds: included ? [...others, id] : others })
    }),
    'edit:export': async (jobId, clipId, edit, { to, format }) => {
      await runJob(jobId)
      if (to === 'file') return `${FOLDER}/clip.${format}`
      const source = clips.find((clip) => clip.id === clipId)!
      const seconds = edit.parts.reduce((sum, part) => sum + part.endMs - part.startMs, 0) / 1000 / edit.speed
      return addClip({ ...newClip('trim', seconds), title: `${source.title} (edited)`, sourceClipId: clipId, sizeBytes: 12e6 })
    },
    'edit:combine': async (jobId, ids) => {
      await runJob(jobId)
      return addClip({ ...newClip('trim', clips.filter((clip) => ids.includes(clip.id)).reduce((sum, clip) => sum + clip.durationMs, 0) / 1000), title: 'Combined clips' })
    },
    'edit:cancel': (jobId) => void cancelled.add(jobId),
    'library:showInFolder': () => undefined,
    'library:openFolder': () => undefined,
    'library:trim': async (id, startMs, endMs) => {
      await wait(700)
      const source = clips.find((clip) => clip.id === id)!
      return addClip({ ...newClip('trim', (endMs - startMs) / 1000), title: `${source.title} (trimmed)`, sourceClipId: id, sizeBytes: Math.round((source.sizeBytes * (endMs - startMs)) / source.durationMs) })
    },
    'discord:get': () => discord,
    'discord:connect': () =>
      new Promise((resolve, reject) => {
        connecting = reject
        setTimeout(() => {
          connecting = null
          setDiscord({ name: 'Robin', status: 'ok', connectedAt: Date.now(), servers: [SQUAD], mainId: SQUAD.id })
          resolve(discord!)
        }, 2500)
      }),
    'discord:cancelConnect': () => connecting?.(new AppError('cancelled', 'Signing in to Discord was cancelled.')),
    'discord:disconnect': () => setDiscord(null),
    'discord:refresh': async () => {
      await wait(900)
      if (added && discord && !discord.servers.length) setDiscord({ ...discord, servers: [SQUAD], mainId: SQUAD.id })
      return discord
    },
    'discord:setMain': (mainId) => (setDiscord({ ...discord!, mainId }), discord!),
    'discord:openChannel': () => undefined,
    'discord:addBot': () => void (added = true),
    'discord:copyRequest': () => undefined,
    'uploads:enqueue': (id, { serverId } = {}) => {
      if (!openServers(discord).length) throw new AppError('not_connected', 'Sign in with Discord in Settings before uploading.')
      const clip = putClip(id, { upload: upload('uploading') })
      void runUpload(id, serverId)
      return clip
    },
    'uploads:shrink': async (id, serverId) => {
      await runJob(id)
      void runUpload(putClip(id, { upload: upload('uploading') }).id, serverId)
      return clips.find((clip) => clip.id === id)!
    },
    'uploads:state': () => uploads,
    'uploads:pause': (paused) => ((uploads = { paused }), emit('uploads:changed', uploads), uploads),
    'uploads:cancel': (id) => putClip(id, { upload: upload('none') }),
    'uploads:openMessage': () => undefined,
  }

  ;(window as { __mockMedia?: (kind: string, id: string) => string }).__mockMedia = (kind, id) => (kind === 'thumb' || clips.find((clip) => clip.id === id)?.kind === 'screenshot' ? mockFrame(id) : mockVideo())

  return {
    async invoke(channel, ...args) {
      try {
        const value = await (handlers[channel] as (...a: unknown[]) => unknown)(...args)
        return structuredClone({ ok: true, value }) as Reply<never>
      } catch (error) {
        const known = error instanceof AppError
        return { ok: false, error: { code: known ? error.code : 'unknown', message: known ? error.message : 'Something went wrong.' } }
      }
    },
    on(channel, listener) {
      const set = listeners.get(channel) ?? new Set()
      set.add(listener as never)
      listeners.set(channel, set)
      return () => void set.delete(listener as never)
    },
    pathOf: (file) => `${FOLDER}/${file.name}`,
  }
}

/** Put a real MP4 at src/renderer/public/mock.mp4 (git-ignored) to exercise the player. */
const mockVideo = (): string => '/mock.mp4'

/** Drawn stand-ins for game footage, so pages are judged with the kind of picture they will really hold. */
const FRAMES = [1, 2, 3, 4, 5, 6, 7, 9]
function mockFrame(id: string): string {
  if (id === 'clip-8.5') return '/mock/drift.png'
  const number = Math.floor(Number(id.replace('clip-', '')))
  return `/mock/clip-${FRAMES.includes(number) ? number : FRAMES[number % FRAMES.length]}.jpg`
}
