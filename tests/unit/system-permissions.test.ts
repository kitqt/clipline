import { describe, expect, it, vi } from 'vitest'
import type { PermissionKind, Platform } from '@shared/types'
import { createPermissionService } from '../../src/main/system/permissions'

type Status = 'not-determined' | 'granted' | 'denied' | 'restricted' | 'unknown'

function setup(platform: Platform, statuses: Partial<Record<PermissionKind, Status>> = {}, remembered: Record<string, boolean> = {}, forget = async (): Promise<unknown> => undefined) {
  // Like macOS: screen access is only ever reported as granted or denied
  const status: Record<PermissionKind, Status> = { screen: 'denied', microphone: 'not-determined', camera: 'not-determined', ...statuses }
  const systemPreferences = {
    getMediaAccessStatus: (kind: PermissionKind) => status[kind],
    askForMediaAccess: vi.fn(async (kind: 'microphone' | 'camera') => ((status[kind] = 'granted'), true)),
    getUserDefault: (key: string) => remembered[key] ?? false,
    setUserDefault: (key: string, _type: string, value: boolean) => void (remembered[key] = value),
  }
  const getSources = vi.fn(async (): Promise<never[]> => {
    if (status.screen !== 'granted') throw new Error('Failed to get sources.')
    return []
  })
  const openExternal = vi.fn(async (_url: string) => undefined)
  const forgetScreenAccess = vi.fn(forget)
  const service = createPermissionService({
    forgetScreenAccess,
    platform, systemPreferences: systemPreferences as never, desktopCapturer: { getSources }, shell: { openExternal }, log: () => undefined,
  })
  return { service, status, systemPreferences, getSources, openExternal, remembered, forgetScreenAccess }
}

describe('macOS', () => {
  it('asks for the screen once, then sends people to System Settings', async () => {
    const { service, getSources, openExternal, remembered } = setup('darwin')
    expect(service.get().screen).toBe('not_asked')
    expect((await service.request('screen')).screen).toBe('denied')
    expect(getSources).toHaveBeenCalledOnce()
    expect(openExternal).not.toHaveBeenCalled()
    await service.request('screen')
    expect(openExternal).toHaveBeenCalledExactlyOnceWith('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
    // Remembered after the app restarts
    expect(setup('darwin', {}, remembered).service.get().screen).toBe('denied')
    expect(setup('darwin', { screen: 'granted' }, remembered).service.get().screen).toBe('granted')
  })

  it('clears access that belongs to an earlier build before asking again, once per run', async () => {
    const { service, getSources, openExternal, forgetScreenAccess } = setup('darwin', {}, { askedForScreenAccess: true })
    expect(service.get().screen).toBe('denied')
    service.openSystemSettings('microphone')
    expect(forgetScreenAccess).not.toHaveBeenCalled()
    service.openSystemSettings('screen')
    await vi.waitFor(() => expect(openExternal).toHaveBeenCalledTimes(2))
    expect(openExternal).toHaveBeenLastCalledWith('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
    // Cleared first, then asked, so that the app is in the list when the page opens
    expect(forgetScreenAccess.mock.invocationCallOrder[0]).toBeLessThan(getSources.mock.invocationCallOrder[0]!)
    expect(getSources.mock.invocationCallOrder[0]).toBeLessThan(openExternal.mock.invocationCallOrder[1]!)
    // By now the switch may be on, although this run cannot tell
    service.openSystemSettings('screen')
    await service.request('screen')
    expect(forgetScreenAccess).toHaveBeenCalledOnce()
  })

  it('still opens System Settings when the old access cannot be cleared', async () => {
    const { service, openExternal } = setup('darwin', {}, { askedForScreenAccess: true }, () => Promise.reject(new Error('tccutil failed')))
    await service.request('screen')
    expect(openExternal).toHaveBeenCalledOnce()
  })

  it('leaves granted access alone', async () => {
    const { service, getSources, openExternal, forgetScreenAccess } = setup('darwin', { screen: 'granted' })
    expect((await service.request('screen')).screen).toBe('granted')
    expect(getSources).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()
    service.openSystemSettings('screen')
    expect(openExternal).toHaveBeenCalledOnce()
    expect(forgetScreenAccess).not.toHaveBeenCalled()
  })

  it('asks for the microphone and camera, or opens their settings after a refusal', async () => {
    const { service, systemPreferences, openExternal } = setup('darwin', { camera: 'denied' })
    expect((await service.request('microphone')).microphone).toBe('granted')
    expect(systemPreferences.askForMediaAccess).toHaveBeenCalledExactlyOnceWith('microphone')
    expect((await service.request('camera')).camera).toBe('denied')
    expect(openExternal).toHaveBeenCalledExactlyOnceWith('x-apple.systempreferences:com.apple.preference.security?Privacy_Camera')
  })
})

describe('Windows', () => {
  it('needs nothing for the screen and points to the privacy settings for a blocked microphone', async () => {
    const { service, openExternal, getSources } = setup('win32', { screen: 'granted', microphone: 'denied' })
    expect(service.get()).toEqual({ screen: 'not_needed', microphone: 'denied', camera: 'granted' })
    await service.request('screen')
    await service.request('camera')
    service.openSystemSettings('screen')
    expect(openExternal).not.toHaveBeenCalled()
    await service.request('microphone')
    expect(openExternal).toHaveBeenCalledExactlyOnceWith('ms-settings:privacy-microphone')
    expect(getSources).not.toHaveBeenCalled()
  })
})
