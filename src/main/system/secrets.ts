// Small secrets (the Discord connection), encrypted with a key held by the system's own keychain.
import { chmodSync, copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { AppError } from '@shared/errors'
import type { Log, SecretStore } from '../contracts'

const OWNER_ONLY = 0o600

export function createSecretStore(options: {
  file: string
  safeStorage: Pick<Electron.SafeStorage, 'isEncryptionAvailable' | 'encryptString' | 'decryptString'>
  log: Log
}): SecretStore {
  const { file, safeStorage, log } = options
  /** Encrypted, as base64 */
  let values = load(file, log)

  const replace = (next: Map<string, string>): void => {
    try {
      writePrivately(file, JSON.stringify(Object.fromEntries(next)))
    } catch (error) {
      log('secrets', 'could not save', error)
      throw new AppError('save_failed', 'Your Discord connection could not be saved. Check that your disk is not full, then try again.')
    }
    values = next
  }

  return {
    get(key) {
      const stored = values.get(key)
      if (stored === undefined) return null
      try {
        return safeStorage.decryptString(Buffer.from(stored, 'base64'))
      } catch {
        log('secrets', `could not decrypt ${key}`)
        return null
      }
    },
    set(key, value) {
      replace(new Map(values).set(key, encrypt(safeStorage, value, log)))
    },
    delete(key) {
      const next = new Map(values)
      if (next.delete(key)) replace(next)
    },
  }
}

function encrypt(safeStorage: Pick<Electron.SafeStorage, 'isEncryptionAvailable' | 'encryptString'>, value: string, log: Log): string {
  try {
    if (safeStorage.isEncryptionAvailable()) return safeStorage.encryptString(value).toString('base64')
    log('secrets', 'encryption is not available')
  } catch {
    log('secrets', 'encryption failed')
  }
  throw new AppError(
    'secrets_unavailable',
    'Your computer did not let the app store this safely, so it was not saved. If you were asked for permission, choose Allow. Otherwise restart your computer and try again.',
  )
}

function load(file: string, log: Log): Map<string, string> {
  try {
    const saved: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (typeof saved !== 'object' || saved === null || Array.isArray(saved)) throw new Error('not a JSON object')
    return new Map(Object.entries(saved).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      // Not the error itself: a JSON error quotes the file's contents.
      log('secrets', 'file was damaged, starting empty')
      try {
        copyFileSync(file, `${file}.bad`)
        chmodSync(`${file}.bad`, OWNER_ONLY)
      } catch {
        // Only a courtesy for finding out what went wrong.
      }
    }
    return new Map()
  }
}

function writePrivately(file: string, text: string): void {
  const temporary = `${file}.tmp`
  mkdirSync(dirname(file), { recursive: true })
  // A leftover temporary file would keep its own permissions.
  rmSync(temporary, { force: true })
  writeFileSync(temporary, text, { mode: OWNER_ONLY, flush: true })
  try {
    renameSync(temporary, file)
  } catch {
    // Windows refuses while a virus scanner or backup has the file open.
    copyFileSync(temporary, file)
    rmSync(temporary, { force: true })
  }
}
