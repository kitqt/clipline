import { MEDIA_SCHEME } from '@shared/constants'
import { AppError } from '@shared/errors'
import type { Bridge, EventChannel, EventMap, InvokeChannel, InvokeMap } from '@shared/ipc'

let bridge: Bridge | undefined = window.clipline

/** The mock is loaded only by `npm run ui`; real builds drop it. */
export async function prepareApi(): Promise<void> {
  if (!bridge && typeof __MOCK_API__ !== 'undefined' && __MOCK_API__) {
    bridge = (await import('./mockApi')).createMockBridge()
  }
  if (!bridge) throw new Error('The app bridge is missing')
}

/** Call the main process. Rejects with an AppError whose message can be shown as is. */
export async function call<C extends InvokeChannel>(
  channel: C,
  ...args: Parameters<InvokeMap[C]>
): Promise<ReturnType<InvokeMap[C]>> {
  const reply = await bridge!.invoke(channel, ...args)
  if (!reply.ok) throw new AppError(reply.error.code, reply.error.message)
  return reply.value
}

export function on<C extends EventChannel>(channel: C, listener: (payload: EventMap[C]) => void): () => void {
  return bridge!.on(channel, listener)
}

/** Where a file dropped on the window lives on the disk; empty when it did not come from there. */
export const pathOf = (file: File): string => bridge!.pathOf(file)

/** Addresses for <video> and <img>. Under the mock these return stand-in media. */
export function mediaUrl(kind: 'video' | 'thumb', clipId: string): string {
  const mock = (window as { __mockMedia?: (kind: string, id: string) => string }).__mockMedia
  return mock ? mock(kind, clipId) : `${MEDIA_SCHEME}://${kind}/${encodeURIComponent(clipId)}`
}
