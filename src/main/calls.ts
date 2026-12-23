// The answers to every call the interface can make (src/shared/ipc.ts).
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, isAbsolute, join } from 'node:path'
import { clipboard, dialog, nativeImage, shell } from 'electron'
import { ADD_BOT_URL, APP_NAME, VIDEO_EXTENSIONS } from '@shared/constants'
import { AppError } from '@shared/errors'
import type { AppInfo, CaptureOptions, Clip, SceneCollection, Settings } from '@shared/types'
import type { Actions } from './actions'
import type {
  Backups, CopyFiles, DiscordService, Editor, EngineService, HotkeyService, Library, PermissionService, SceneStore, SettingsStore, UploadQueue,
} from './contracts'
import type { Handlers } from './ipc'
import { safeName } from './library/names'
import type { MainWindow } from './mainWindow'

const VIDEOS = [{ name: 'Videos', extensions: [...VIDEO_EXTENSIONS] }]
const EXPORT_NAMES = { mp4: 'Video', gif: 'GIF', mp3: 'Sound' }
/** For somebody who manages a server, but may never have heard of this app */
const REQUEST = `Could you add the ${APP_NAME} bot to our server, so we can post our game clips there?
1. Add it here: ${ADD_BOT_URL}
2. Then type /clipline channel in the server to choose where clips go.`

/** The file that carries settings, scenes and sound to another computer */
interface Moved {
  app: string
  settings: unknown
  scenes: unknown
}

export function createCalls(options: {
  /** There is one whenever its page calls */
  window: Pick<MainWindow, 'current' | 'takePlace' | 'open'>
  info: AppInfo
  logDir: string
  dragIcon: string
  settings: SettingsStore
  scenes: SceneStore
  backups: Backups
  permissions: PermissionService
  hotkeys: HotkeyService
  engine: EngineService
  library: Library
  editor: Editor
  discord: DiscordService
  uploads: UploadQueue
  copyFiles: CopyFiles
  report: () => Promise<string> | string
  actions: Actions
  pauseHotkeys: (paused: boolean) => void
  /** After scenes were saved or replaced: shortcuts, the engine and the interface have to follow */
  onScenes: (scenes: SceneCollection) => Promise<void>
  thumbnails: (of: CaptureOptions) => Promise<Record<string, string>>
  onAudio: () => Promise<void>
}): Handlers {
  const { window, info, logDir, dragIcon, settings, scenes, backups, permissions, hotkeys, engine, library, editor, discord, uploads, copyFiles, report, actions } = options
  const { clipOf } = actions

  const pick = async (choice: Electron.OpenDialogOptions): Promise<string[]> => {
    const { canceled, filePaths } = await dialog.showOpenDialog(window.current()!, choice)
    return canceled ? [] : filePaths
  }
  const pickOne = async (choice: Electron.OpenDialogOptions): Promise<string | null> => (await pick(choice))[0] ?? null
  const pickPlace = async (name: string, extension: string, kind: string): Promise<string | null> => {
    const { canceled, filePath } = await dialog.showSaveDialog(window.current()!, { defaultPath: name, filters: [{ name: kind, extensions: [extension] }] })
    if (canceled || !filePath) return null
    return extname(filePath) ? filePath : `${filePath}.${extension}`
  }
  const openHttps = (url: string | null | undefined): void => {
    if (url?.startsWith('https://discord.com/')) void shell.openExternal(url)
  }
  /** The files of these clips, for handing them to other programs */
  const filesOf = (ids: string[]): string[] => {
    const files = ids.map(clipOf).filter((clip) => !clip.fileMissing).map((clip) => clip.filePath)
    if (!files.length) throw new AppError('file_missing', ids.length === 1 ? 'That file is no longer on this computer.' : 'Those files are no longer on this computer.')
    return files
  }
  const openPath = async (path: string): Promise<void> => {
    if (await shell.openPath(path)) throw new AppError('cannot_open', 'Your computer has no app that can open this.')
  }

  /** Settings and scenes from a copy or from another computer. Setup stays done, and the clips folder only follows if asked. */
  const takeOver = async (next: { settings: unknown; scenes: unknown }, keep: Partial<Settings>): Promise<Settings> => {
    backups.make()
    // Checked first: this throws without changing anything.
    scenes.replace(next.scenes)
    const result = settings.replace({ ...(next.settings as object), ...keep })
    await options.onScenes(scenes.get())
    await options.onAudio()
    return result
  }
  const unusable = (): AppError => new AppError('invalid_file', `This file was not made by ${APP_NAME}, or it is damaged.`)

  const cancelUpload = ({ id, upload }: Clip): void => {
    if (upload.state === 'queued' || upload.state === 'uploading') uploads.cancel(id)
  }
  const dragPicture = (id: string): Electron.NativeImage => {
    const file = library.thumbnailPath(id)
    const picture = file ? nativeImage.createFromPath(file) : nativeImage.createEmpty()
    return picture.isEmpty() ? nativeImage.createFromPath(dragIcon).resize({ width: 64 }) : picture.resize({ width: 160 })
  }

  return {
    'app:info': () => info,
    'app:firstPlace': () => window.takePlace(),
    'app:openLogs': () => openPath(logDir),
    'app:saveReport': async () => {
      const file = await pickPlace(`${APP_NAME} report.txt`, 'txt', 'Text')
      if (file) await writeFile(file, await report())
      return file
    },

    'settings:get': () => settings.get(),
    'settings:defaults': () => settings.defaults(),
    'settings:update': (patch) => settings.update(patch),
    'settings:backUp': () => void backups.make(),
    'settings:chooseFolder': () => pickOne({ properties: ['openDirectory', 'createDirectory'], defaultPath: settings.get().saveFolder }),
    'settings:backups': () => backups.list(),
    'settings:restore': (id) => {
      const files = backups.read(id)
      return takeOver({ settings: files['settings.json'], scenes: files['scenes.json'] }, { setupComplete: true })
    },
    'settings:exportFile': async () => {
      const file = await pickPlace(`${APP_NAME} settings.json`, 'json', 'Settings')
      const moved: Moved = { app: APP_NAME, settings: settings.get(), scenes: { scenes: scenes.get(), audio: scenes.getAudio() } }
      if (file) await writeFile(file, JSON.stringify(moved, null, 2))
      return file
    },
    'settings:importFile': async () => {
      const file = await pickOne({ properties: ['openFile'], filters: [{ name: 'Settings', extensions: ['json'] }] })
      if (!file) return null
      const moved = await readFile(file, 'utf8').then((text) => JSON.parse(text) as Partial<Moved>).catch(() => { throw unusable() })
      if (moved?.app !== APP_NAME || !moved.settings || !moved.scenes) throw unusable()
      // The folder of another computer does not exist here.
      return takeOver({ settings: moved.settings, scenes: moved.scenes }, { setupComplete: true, saveFolder: settings.get().saveFolder })
    },
    'hotkeys:check': (accelerator) => hotkeys.check(accelerator),
    'hotkeys:pause': options.pauseHotkeys,

    'permissions:get': () => permissions.get(),
    'permissions:request': (kind) => permissions.request(kind),
    'permissions:openSystemSettings': (kind) => permissions.openSystemSettings(kind),

    'engine:status': () => engine.status(),
    'engine:restart': async () => {
      if (engine.status().recording) await actions.setRecording(false)
      return engine.restart()
    },
    'engine:setClipping': actions.setClipping,
    'engine:saveClip': actions.saveClip,
    'engine:screenshot': actions.screenshot,
    'engine:addMarker': actions.addMarker,
    'engine:setRecording': actions.setRecording,
    'engine:captureOptions': async () => {
      await actions.started()
      return engine.captureOptions()
    },
    'engine:thumbnails': async () => {
      // Looking without permission would make macOS ask at a moment nobody expects. The stand-in's screens do not exist.
      const maySee = ['granted', 'not_needed'].includes(permissions.get().screen) && !engine.status().isFake
      return maySee ? options.thumbnails(await engine.captureOptions()) : {}
    },

    'scenes:get': () => scenes.get(),
    'scenes:save': async (collection) => {
      const next = scenes.save(collection)
      await options.onScenes(next)
      return next
    },
    'scenes:activate': actions.activateScene,
    'scenes:showSource': async (source) => {
      const next = scenes.showSource(source)
      await options.onScenes(next)
      return next
    },
    'scenes:chooseImage': () => pickOne({ properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp'] }] }),
    'audio:get': () => scenes.getAudio(),
    'audio:set': async (audio) => {
      const next = scenes.setAudio(audio)
      await options.onAudio()
      return next
    },
    'preview:show': (area) => engine.showPreview(window.current()!, area),
    'preview:hide': () => engine.hidePreview(),

    'library:list': (query) => library.list(query),
    'library:rename': (id, title) => library.rename(id, title),
    'library:setFavourite': (ids, favourite) => ids.forEach((id) => library.setFavourite(id, favourite)),
    'library:setMarkers': (id, markers) => library.setMarkers(id, markers),
    'library:trash': (ids) => {
      // Cancelled, not only interrupted: a clip that is brought back must not be posted by surprise.
      ids.map((id) => library.get(id)).forEach((clip) => clip && cancelUpload(clip))
      return library.trash(ids)
    },
    'library:undoTrash': (undoId) => library.undoTrash(undoId),
    'library:showInFolder': (id) => shell.showItemInFolder(filesOf([id])[0]!),
    'library:openFolder': async () => {
      const { saveFolder } = settings.get()
      // It is only made with the first clip.
      await mkdir(saveFolder, { recursive: true }).catch(() => undefined)
      await openPath(saveFolder)
    },
    'library:openFile': (id) => openPath(filesOf([id])[0]!),
    'library:copyFiles': (ids) => copyFiles(filesOf(ids)),
    'library:dragFiles': (ids) => {
      const files = filesOf(ids)
      window.current()!.webContents.startDrag({ file: files[0]!, files, icon: dragPicture(ids[0]!) })
    },
    'library:import': async (paths) => {
      const chosen = paths?.filter((path) => typeof path === 'string' && isAbsolute(path)) ?? (await pick({ properties: ['openFile', 'multiSelections'], filters: VIDEOS }))
      return chosen.length ? library.import(chosen) : []
    },
    'library:rescan': () => library.rescan(),
    'library:locate': async (id) => {
      const { title } = clipOf(id)
      const file = await pickOne({ title: `Where is “${title}” now?`, properties: ['openFile'] })
      return file ? library.relocate(id, file) : null
    },
    'library:storage': () => library.storage(),
    'library:saveFrame': (id, atMs) => {
      const clip = clipOf(id)
      return library.create(clip, { kind: 'screenshot', label: 'picture', extension: 'png' }, (output) => editor.frame(clip, atMs, output))
    },
    'library:copyFrame': async (id, atMs) => {
      const folder = await mkdtemp(join(tmpdir(), `${APP_NAME}-frame-`))
      try {
        const file = join(folder, 'frame.png')
        await editor.frame(clipOf(id), atMs, file)
        clipboard.writeImage(nativeImage.createFromPath(file))
      } finally {
        await rm(folder, { recursive: true, force: true })
      }
    },
    'library:trim': (id, startMs, endMs) => library.trim(id, startMs, endMs),

    'collections:list': () => library.collections(),
    'collections:create': (name) => library.createCollection(name),
    'collections:rename': (id, name) => library.renameCollection(id, name),
    'collections:remove': (id) => library.removeCollection(id),
    'collections:put': (id, clipIds, included) => library.putInCollection(id, clipIds, included),

    'edit:export': async (jobId, clipId, edit, choice) => {
      const clip = clipOf(clipId)
      const { to, ...how } = choice
      // The library holds only what the player can show.
      if (to === 'library' && how.format === 'mp4') {
        return library.create(clip, { kind: 'trim', label: 'edited', extension: 'mp4' }, (output) => editor.export(jobId, clip, edit, how, output))
      }
      const file = await pickPlace(safeName(clip.title) || 'Clip', how.format, EXPORT_NAMES[how.format])
      if (!file) return null
      if (file === clip.filePath) throw new AppError('same_file', 'That is the clip itself. Choose another name, so the original stays as it is.')
      await editor.export(jobId, clip, edit, how, file)
      return file
    },
    'edit:combine': (jobId, clipIds) => {
      const clips = clipIds.map(clipOf)
      if (clips.length < 2) throw new AppError('too_few', 'Choose at least two clips to join.')
      return library.create(clips[0]!, { kind: 'trim', label: 'joined', extension: 'mp4' }, (output) => editor.combine(jobId, clips, output))
    },
    'edit:cancel': (jobId) => editor.cancel(jobId),

    'discord:get': () => discord.connection(),
    'discord:connect': async () => {
      const connection = await discord.connect()
      window.open()
      return connection
    },
    'discord:cancelConnect': () => discord.cancelConnect(),
    'discord:disconnect': () => discord.disconnect(),
    'discord:refresh': () => discord.refresh(),
    'discord:setMain': (serverId) => discord.setMain(serverId),
    'discord:openChannel': (serverId) => openHttps(discord.connection()?.servers.find(({ id }) => id === serverId)?.channelUrl),
    'discord:addBot': () => openHttps(ADD_BOT_URL),
    'discord:copyRequest': () => clipboard.writeText(REQUEST),

    'uploads:enqueue': (id, how) => uploads.enqueue(id, how),
    'uploads:shrink': actions.shrinkAndUpload,
    'uploads:state': () => uploads.state(),
    'uploads:pause': (paused) => uploads.pause(paused),
    'uploads:cancel': (id) => uploads.cancel(id),
    'uploads:openMessage': (id) => openHttps(library.get(id)?.upload.messageUrl),
  }
}
