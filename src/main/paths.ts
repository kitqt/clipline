import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { app } from 'electron'
import { APP_NAME } from '@shared/constants'

const root = join(import.meta.dirname, '../..')
const packaged = app.isPackaged

const engine = packaged ? join(process.resourcesPath, 'engine') : join(root, 'vendor', 'engine', `${process.platform}-${process.arch}`)

/** Windows has no answer when the Videos folder was deleted, or moved to a drive that is not there now. */
function videos(): string {
  try {
    return app.getPath('videos')
  } catch {
    return join(app.getPath('home'), 'Videos')
  }
}

export const paths = {
  data: () => app.getPath('userData'),
  defaultSaveFolder: () => join(videos(), APP_NAME),
  engine,
  resources: packaged ? process.resourcesPath : join(root, 'resources'),
  ffmpeg: (): string => {
    // The engine brings its own FFmpeg. Without the engine, a developer can still run the app with the stand-in engine.
    const engineCopy = join(engine, 'obs-studio-node', ...(process.platform === 'darwin' ? ['Frameworks', 'ffmpeg'] : ['ffmpeg.exe']))
    return packaged || existsSync(engineCopy) ? engineCopy : (createRequire(import.meta.url)('ffmpeg-static') as string)
  },
}
