import { describe, expect, it, vi } from 'vitest'
import type { DisplayOption } from '@shared/types'
import { takeThumbnails } from '../../src/main/system/thumbnails'

const picture = (name: string) => ({ isEmpty: () => !name, toJPEG: () => Buffer.from(name) })
const source = (id: string, name: string, display_id = '', image = name) => ({ id, name, display_id, thumbnail: picture(image) }) as unknown as Electron.DesktopCapturerSource
const display = (id: string, name: string, width: number, height: number, primary = false): DisplayOption => ({ id, name, width, height, primary })
const electronDisplay = (id: number, label: string, width: number, height: number, scaleFactor = 1) => ({ id, label, size: { width, height }, scaleFactor }) as Electron.Display

const take = async (platform: 'darwin' | 'win32', given: Parameters<typeof takeThumbnails>[0], screens: Electron.Display[], sources: Electron.DesktopCapturerSource[]) => {
  const desktopCapturer = { getSources: vi.fn(async () => sources) }
  const found = await takeThumbnails(given, { desktopCapturer, platform, screen: { getAllDisplays: () => screens, getPrimaryDisplay: () => screens[0]! } })
  return Object.fromEntries(Object.entries(found).map(([id, url]) => [id, Buffer.from(url.replace('data:image/jpeg;base64,', ''), 'base64').toString()]))
}

describe('pictures of screens and windows', () => {
  it('finds each window by its number on macOS and by its title on Windows', async () => {
    const sources = [source('window:71:0', 'Notes'), source('window:72:0', 'Chat'), source('window:73:0', 'Small', '', '')]
    const windows = (...ids: string[]) => ({ displays: [], windows: ids.map((id, index) => ({ id, app: 'x', title: ['Chat', 'Gone', 'Small'][index]! })) })
    const screens = [electronDisplay(1, 'Main', 100, 100)]
    expect(await take('darwin', windows('72', '99', '73'), screens, sources)).toEqual({ 72: 'Chat' })
    expect(await take('win32', windows('Chat:Main:chat.exe', 'Gone:Main:gone.exe', 'Small:Main:small.exe'), screens, sources)).toEqual({ 'Chat:Main:chat.exe': 'Chat' })
  })

  it('finds each screen by what it is, its name or its size', async () => {
    const screens = [electronDisplay(1, '', 1280, 720, 2), electronDisplay(2, 'LG', 1920, 1080), electronDisplay(3, '', 1707, 960, 1.5)]
    const sources = screens.map(({ id }) => source(`screen:${id}:0`, `Screen ${id}`, String(id)))
    const displays = [display('c', 'Display', 2560, 1440), display('b', 'LG', 1920, 1080), display('a', 'Display', 2560, 1440, true)]
    expect(await take('win32', { displays, windows: [] }, screens, sources)).toEqual({ a: 'Screen 1', b: 'Screen 2', c: 'Screen 3' })
  })

  it('rather shows no picture than the wrong one', async () => {
    const screens = [electronDisplay(1, 'A', 100, 100), electronDisplay(2, 'B', 1920, 1080), electronDisplay(3, 'B', 1920, 1080)]
    const sources = screens.map(({ id }) => source(`screen:${id}:0`, `Screen ${id}`, String(id)))
    expect(await take('win32', { displays: [display('b', 'B', 1920, 1080)], windows: [] }, screens, sources)).toEqual({})
  })
})
