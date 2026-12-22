import { describe, expect, it, vi } from 'vitest'
import type { Platform } from '@shared/types'
import { createLoginItem } from '../../src/main/system/loginItem'

function setup(platform: Platform, options: { argv?: string[]; isPackaged?: boolean; settings?: object } = {}) {
  const { argv = ['Clipline.exe'], isPackaged = true, settings = {} } = options
  const app = {
    isPackaged,
    getLoginItemSettings: vi.fn(() => ({ openAtLogin: false, wasOpenedAtLogin: false, ...settings })),
    setLoginItemSettings: vi.fn(),
  }
  return { app, item: createLoginItem({ app: app as never, platform, argv }) }
}

describe('opening at sign-in', () => {
  it('knows on Windows that signing in opened the app, so the window can stay closed', () => {
    const { app, item } = setup('win32')
    item.set(true)
    const [{ openAtLogin, args }] = app.setLoginItemSettings.mock.calls[0]!
    expect(openAtLogin).toBe(true)
    expect(setup('win32', { argv: ['Clipline.exe', ...args] }).item.openedByIt()).toBe(true)
    expect(item.openedByIt()).toBe(false)
  })

  it('asks macOS, which knows it itself', () => {
    const { app, item } = setup('darwin', { settings: { wasOpenedAtLogin: true } })
    expect(item.openedByIt()).toBe(true)
    item.set(true)
    expect(app.setLoginItemSettings).toHaveBeenCalledExactlyOnceWith({ openAtLogin: true })
  })

  it('puts a missing entry back on Windows, but leaves one alone that may be switched off in Task Manager', () => {
    const missing = setup('win32')
    missing.item.repair(false)
    expect(missing.app.setLoginItemSettings).not.toHaveBeenCalled()
    missing.item.repair(true)
    expect(missing.app.setLoginItemSettings).toHaveBeenCalledOnce()
    // Windows finds the entry only when asked with the same words it was written with.
    expect(missing.app.getLoginItemSettings).toHaveBeenCalledWith({ args: missing.app.setLoginItemSettings.mock.calls[0]![0].args })

    const present = setup('win32', { settings: { openAtLogin: true, executableWillLaunchAtLogin: false } })
    present.item.repair(true)
    expect(present.app.setLoginItemSettings).not.toHaveBeenCalled()
  })

  it('never registers a developer’s copy', () => {
    const { app, item } = setup('win32', { isPackaged: false })
    item.set(true)
    item.repair(true)
    expect(app.setLoginItemSettings).not.toHaveBeenCalled()
  })
})
