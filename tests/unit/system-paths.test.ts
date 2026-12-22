import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getPath = vi.hoisted(() => vi.fn<(name: string) => string>())
vi.mock('electron', () => ({ app: { isPackaged: false, getPath } }))
const { paths } = await import('../../src/main/paths')

beforeEach(() => void getPath.mockReset())

describe('the folder for clips', () => {
  it('is in the system’s own Videos folder, wherever that was moved to', () => {
    getPath.mockReturnValue(join('/OneDrive', 'Vidéos'))
    expect(paths.defaultSaveFolder()).toBe(join('/OneDrive', 'Vidéos', 'Clipline'))
    expect(getPath).toHaveBeenCalledExactlyOnceWith('videos')
  })

  it('does not keep the app from starting when Windows cannot find the Videos folder', () => {
    getPath.mockImplementation((name) => {
      if (name === 'videos') throw new Error("Failed to get 'videos' path")
      return join('/Users', 'someone')
    })
    expect(paths.defaultSaveFolder()).toBe(join('/Users', 'someone', 'Videos', 'Clipline'))
  })
})
