import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HotkeyAction } from '../../src/main/contracts'
import { createHotkeyService } from '../../src/main/system/hotkeys'
import type { Platform } from '@shared/types'

function setup(platform: Platform = 'win32', takenByOthers: string[] = []) {
  const registered = new Map<string, () => void>()
  const globalShortcut = {
    register: vi.fn((accelerator: string, press: () => void) => {
      if (takenByOthers.includes(accelerator) || registered.has(accelerator)) return false
      registered.set(accelerator, press)
      return true
    }),
    unregister: vi.fn((accelerator: string) => void registered.delete(accelerator)),
  }
  const service = createHotkeyService({ globalShortcut, platform, log: () => undefined })
  const heard: HotkeyAction[] = []
  service.onPressed((action) => heard.push(action))
  return { service, registered, globalShortcut, heard, press: (accelerator: string) => registered.get(accelerator)!() }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('apply', () => {
  it('touches only what changed', () => {
    const { service, globalShortcut, registered, heard, press } = setup()
    service.apply([{ accelerator: 'Control+F10', action: 'saveClip' }, { accelerator: 'Control+F9', action: 'toggleRecording' }])
    globalShortcut.register.mockClear()
    service.apply([{ accelerator: 'Control+F10', action: { scene: 'a' } }, { accelerator: 'Control+F8', action: 'toggleRecording' }])
    expect(globalShortcut.register.mock.calls.map(([accelerator]) => accelerator)).toEqual(['Control+F8'])
    expect(globalShortcut.unregister.mock.calls).toEqual([['Control+F9']])
    expect([...registered.keys()]).toEqual(['Control+F10', 'Control+F8'])
    press('Control+F10')
    expect(heard).toEqual([{ scene: 'a' }])
  })

  it('returns duplicates, taken shortcuts and nonsense; the first of a pair wins', () => {
    const { service, heard, press } = setup('win32', ['Alt+F10'])
    const save = { accelerator: 'Ctrl+Shift+K', action: 'saveClip' as const }
    const refused = [
      { accelerator: 'Shift+Control+k', action: 'toggleRecording' as const },
      { accelerator: 'Alt+F10', action: { scene: 'a' } },
      { accelerator: 'Ctrl+Banana', action: { scene: 'b' } },
    ]
    expect(service.apply([save, ...refused])).toEqual(refused)
    press('Ctrl+Shift+K')
    expect(heard).toEqual(['saveClip'])
  })

  it('survives Electron throwing', () => {
    const { service, globalShortcut } = setup()
    globalShortcut.register.mockImplementation(() => { throw new TypeError('conversion failure') })
    const binding = { accelerator: 'Control+F10', action: 'saveClip' as const }
    expect(service.apply([binding])).toEqual([binding])
    expect(service.check('Control+F10').ok).toBe(false)
  })

  it('tries a refused shortcut again next time', () => {
    const taken = ['Control+F10']
    const { service } = setup('win32', taken)
    const binding = { accelerator: 'Control+F10', action: 'saveClip' as const }
    expect(service.apply([binding])).toEqual([binding])
    taken.length = 0
    expect(service.apply([binding])).toEqual([])
  })

  it('lets go of everything when disposed', () => {
    const { service, registered } = setup()
    service.apply([{ accelerator: 'Control+F10', action: 'saveClip' }])
    service.dispose()
    expect(registered.size).toBe(0)
  })
})

describe('a held key', () => {
  it('counts once, even with the half-second pause Windows makes before repeating', () => {
    const { service, heard, press } = setup()
    service.apply([{ accelerator: 'Control+F9', action: 'toggleRecording' }, { accelerator: 'Control+F10', action: 'saveClip' }])
    press('Control+F9')
    vi.advanceTimersByTime(500)
    for (let i = 0; i < 60; i++) {
      press('Control+F9')
      vi.advanceTimersByTime(33)
    }
    press('Control+F10')
    expect(heard).toEqual(['toggleRecording', 'saveClip'])
    vi.advanceTimersByTime(700)
    press('Control+F9')
    expect(heard).toHaveLength(3)
  })
})

describe('check', () => {
  it('tries the shortcut and lets go of it again', () => {
    const { service, registered } = setup('win32', ['Alt+F10'])
    expect(service.check('Control+F10')).toEqual({ ok: true, reason: null })
    expect(registered.size).toBe(0)
    expect(service.check('Alt+F10').reason).toMatch(/already using/)
  })

  it('knows our own shortcuts, however they are written, and leaves them working', () => {
    const { service, registered } = setup('darwin')
    service.apply([{ accelerator: 'Control+Command+C', action: 'saveClip' }])
    expect(service.check('CommandOrControl+Ctrl+c').reason).toBe('You already use this shortcut to save a clip. Choose a different one.')
    expect(registered.has('Control+Command+C')).toBe(true)
  })

  it.each<[HotkeyAction, string]>([
    ['saveShortClip', 'to save a short clip'], ['addMarker', 'to mark a moment'], ['screenshot', 'to take a screenshot'],
    ['toggleClipping', 'to turn clipping on and off'], ['toggleMic', 'to mute and unmute your microphone'], [{ scene: 'a' }, 'to switch scenes'],
  ])('names what our own shortcut does: %j', (action, purpose) => {
    const { service } = setup()
    service.apply([{ accelerator: 'Control+F7', action }])
    expect(service.check('Control+F7').reason).toBe(`You already use this shortcut ${purpose}. Choose a different one.`)
  })

  it.each<[Platform, string, RegExp]>([
    ['win32', '', /cannot be used/], ['win32', 'Control', /cannot be used/], ['win32', 'Control+K+L', /cannot be used/],
    ['win32', 'AltGr+K', /cannot be used/], ['win32', 'K', /needed for typing/], ['win32', 'Shift+K', /used for typing/],
    ['win32', 'Super+K', /Windows key/], ['win32', 'Control+C', /everyday/], ['win32', 'CommandOrControl+S', /everyday/],
    ['win32', 'Alt+F4', /computer uses/], ['darwin', 'Command+Q', /everyday/], ['darwin', 'Command+Shift+4', /computer uses/],
    ['darwin', 'CmdOrCtrl+Space', /computer uses/],
  ])('refuses %s %j before trying it', (platform, accelerator, reason) => {
    const { service, globalShortcut } = setup(platform)
    expect(service.check(accelerator)).toEqual({ ok: false, reason: expect.stringMatching(reason) })
    expect(globalShortcut.register).not.toHaveBeenCalled()
  })

  it.each<[Platform, string]>([
    ['win32', 'F8'], ['win32', 'Shift+F8'], ['win32', 'MediaStop'], ['win32', 'Alt+`'], ['win32', 'Control+num1'], ['win32', 'Control+Plus'],
    ['darwin', 'Control+Command+R'], ['darwin', 'Command+Shift+K'], ['darwin', 'Option+PageUp'], ['darwin', 'Super+Alt+K'],
  ])('allows %s %s', (platform, accelerator) => {
    expect(setup(platform).service.check(accelerator)).toEqual({ ok: true, reason: null })
  })
})
