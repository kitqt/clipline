import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFrontApp } from '../../src/main/system/frontApp'

afterEach(() => void vi.useRealTimers())

function onWindows(...titles: string[]) {
  const windows = async () => titles.map((name, index) => ({ id: `window:${index}:0`, name }))
  return createFrontApp({ platform: 'win32', windows, ownName: 'Clipline', log: () => undefined })()
}
function onMac(name: string, bundle = 'com.example.app') {
  const calls: string[][] = []
  const run = async (_file: string, args: string[]) => {
    calls.push(args)
    return args[0] === 'front' ? 'ASN:0x0-0x797797:\n' : `"LSDisplayName"="${name}"\n"CFBundleIdentifier"="${bundle}"\n`
  }
  const front = createFrontApp({ platform: 'darwin', windows: async () => [], ownName: 'Clipline', run, log: () => undefined })
  return { front, calls }
}

describe('on Windows', () => {
  it.each<[string, string | null]>([
    // Programs end their title with their name
    ['#general | Friday - Discord', 'Discord'],
    ['general | Friday - Discord', 'Discord'],
    ['How to - win - YouTube - Google Chrome', 'Google Chrome'],
    ['News - Google Chrome (Incognito)', 'Google Chrome'],
    ['News — Mozilla Firefox Private Browsing', 'Mozilla Firefox'],
    ['News and 3 more pages - Personal - Microsoft\u200b Edge', 'Microsoft Edge'],
    ['Search results - Opera', 'Opera'],
    ['*notes.txt - Notepad', 'Notepad'],
    ['Administrator: Windows PowerShell', 'Windows PowerShell'],
    ['(3) WhatsApp', 'WhatsApp'],
    // Games
    ['Hades', 'Hades'],
    ['Minecraft 1.21', 'Minecraft 1.21'],
    ['Minecraft* 1.21.4 - Multiplayer (3rd-party Server)', 'Minecraft'],
    ['Minecraft Dungeons', 'Minecraft Dungeons'],
    ['Portal 2', 'Portal 2'],
    ['2048', '2048'],
    ['Counter-Strike 2', 'Counter-Strike 2'],
    ['Terraria: Shut Up and Dig Gaiden!', 'Terraria'],
    ['osu!  - Camellia - Exit This Earth [Evolution]', 'osu!'],
    ['ELDEN RING™', 'ELDEN RING'],
    ['Cyberpunk 2077 (C) 2020 by CD Projekt RED', 'Cyberpunk 2077'],
    ["Baldur's Gate 3 (3440x1440) - (Vulkan) - (8 + 8 WT)", "Baldur's Gate 3"],
    ['Divinity: Original Sin 2 (3.6.117.3735, DX11)', 'Divinity Original Sin 2'],
    // Numbers that change all the time
    ['Hades v1.38290', 'Hades'],
    ['Factorio 1.1.100', 'Factorio'],
    ['Quake - 144 FPS', 'Quake'],
    ['Quake | FPS: 143.8 | 6 ms', 'Quake'],
    ['Quake v2.1 (64-bit) [60 fps]', 'Quake'],
    ['Dolphin 5.0 | JIT64 DC | OpenGL | HLE | FPS: 60 - VPS: 60 - 100%', 'Dolphin'],
    ['OBS 30.2.3 - Profile: Untitled - Scenes: Untitled', 'OBS'],
    // Not a program anyone plays
    ['Clipline', null],
    ['Videos - File Explorer', null],
    ['Dokumente – Explorer', null],
    ['Program Manager', null],
    ['Task Switching', null],
    ['144 FPS', null],
    ['CON', null],
  ])('%j is %j', async (title, name) => {
    expect(await onWindows(title, 'Something behind it')).toBe(name)
  })

  it('looks past windows without a title, such as our own message over the game', async () => {
    expect(await onWindows('', ' ', 'Hades', 'Discord')).toBe('Hades')
    expect(await onWindows()).toBeNull()
  })

  it('gives a name that can be a folder', async () => {
    expect(await onWindows('..What/is\\this: a "game"?<*>.. ')).toBe('What is this a game')
    const long = await onWindows('Very long name '.repeat(20))
    expect(long!.length).toBeLessThanOrEqual(60)
    expect(long).not.toMatch(/\s$/)
  })
})

describe('on a Mac', () => {
  it('asks the system, and only about the program in front', async () => {
    const { front, calls } = onMac('Hades II')
    expect(await front()).toBe('Hades II')
    expect(calls).toEqual([['front'], ['info', '-only', 'name,bundleid', 'ASN:0x0-0x797797:']])
  })

  it.each([['Finder', 'com.apple.finder'], ['Fenster', 'com.apple.finder'], ['loginwindow', 'com.apple.loginwindow'], ['Clipline', 'app.clipline.desktop'], ['', '']])(
    'does not count %j (%s)', async (name, bundle) => expect(await onMac(name, bundle).front()).toBeNull())

  it.runIf(process.platform === 'darwin')('understands what this Mac really answers', async () => {
    const problems: unknown[] = []
    const front = createFrontApp({ platform: 'darwin', windows: async () => [], ownName: 'Clipline', log: (...all) => problems.push(all) })
    const name = await front()
    expect(name === null || name.length > 0).toBe(true)
    expect(problems).toEqual([])
  })
})

describe('when it goes wrong', () => {
  it.each(['darwin', 'win32'] as const)('never throws on %s', async (platform) => {
    const fail = async (): Promise<never> => { throw new Error('no') }
    expect(await createFrontApp({ platform, windows: fail, run: fail, ownName: 'Clipline', log: () => undefined })()).toBeNull()
  })

  it('does not hold up a clip', async () => {
    vi.useFakeTimers()
    const never = () => new Promise<never>(() => undefined)
    const name = createFrontApp({ platform: 'win32', windows: never, ownName: 'Clipline', log: () => undefined })()
    await vi.advanceTimersByTimeAsync(700)
    expect(await name).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })
})
