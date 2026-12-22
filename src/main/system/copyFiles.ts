// Puts files on the clipboard the way Finder and Explorer do, so that they can be pasted into Discord or a folder.
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { AppError } from '@shared/errors'
import type { Platform } from '@shared/types'
import type { CopyFiles, Log } from '../contracts'

/** PowerShell alone can take a few seconds to start on a slow computer. */
const LIMIT_MS = 15_000
/** Windows allows 32 767 characters per variable. */
const MAX_NAMES = 32_000
/** The names travel in a variable, so nothing in them can ever be read as a command. No file name on Windows contains "|". */
const COMMAND = "$ErrorActionPreference = 'Stop'; Set-Clipboard -LiteralPath ($env:CLIPLINE_FILES -split '[|]')"

type Run = (file: string, args: string[], env: NodeJS.ProcessEnv) => Promise<unknown>
const start: Run = (file, args, env) => promisify(execFile)(file, args, { env, timeout: LIMIT_MS, windowsHide: true })

export function createCopyFiles(options: {
  platform: Platform
  clipboard: Pick<Electron.Clipboard, 'writeBuffer'>
  run?: Run
  log: Log
}): CopyFiles {
  const { platform, clipboard, run = start, log } = options

  /** Electron can only write text and pictures here. Windows' own PowerShell is always there; newer ones lack -LiteralPath. */
  const onWindows = async (paths: string[]): Promise<void> => {
    const names = paths.join('|')
    if (names.length > MAX_NAMES) throw new AppError('too_many', 'That is too many clips at once. Select fewer and try again.')
    const powershell = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    await run(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', COMMAND], { ...process.env, CLIPLINE_FILES: names })
  }

  return async (paths) => {
    if (!paths.length) return
    try {
      if (platform === 'win32') await onWindows(paths)
      // macOS adds the newer kind, one file address each, to this older list by itself.
      else clipboard.writeBuffer('NSFilenamesPboardType', Buffer.from(propertyList(paths)))
    } catch (error) {
      if (error instanceof AppError) throw error
      log('clipboard', 'could not copy files', error)
      throw new AppError('copy_failed', 'The files could not be copied. Try again, or drag them out of the window instead.')
    }
  }
}

function propertyList(paths: string[]): string {
  const safe = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><array>${paths.map((path) => `<string>${safe(path)}</string>`).join('')}</array></plist>`
}
