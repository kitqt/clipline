import { join } from 'node:path'
import { app, dialog } from 'electron'
import { APP_NAME } from '@shared/constants'
import { AppError } from '@shared/errors'
import { registerMediaScheme } from './library/protocol'
import { runApp } from './app'
import { paths } from './paths'
import { createLog } from './system/log'

// Tests and trial runs keep their data apart from the real app's.
const dataDir = process.env['CLIPLINE_DATA_DIR']
if (dataDir) app.setPath('userData', dataDir)

if (app.requestSingleInstanceLock()) {
  registerMediaScheme()
  void app
    .whenReady()
    .then(runApp)
    .catch((error: unknown) => {
      console.error(error)
      createLog({ dir: join(paths.data(), 'logs') })('app', 'could not start', error)
      const reason = error instanceof AppError ? error.message : 'Restart your computer and try again. If that does not help, install the app again. Your clips are not affected.'
      dialog.showErrorBox(`${APP_NAME} could not start`, reason)
      app.exit(1)
    })
} else {
  app.quit()
}
