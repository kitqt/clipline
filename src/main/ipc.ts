// Connects every channel in src/shared/ipc.ts to its handler.
import { ipcMain, type BrowserWindow } from 'electron'
import { AppError } from '@shared/errors'
import { INVOKE_CHANNELS, type EventChannel, type EventMap, type InvokeChannel, type InvokeMap, type Reply } from '@shared/ipc'
import type { Log } from './contracts'

export type Handlers = {
  [C in InvokeChannel]: (...args: Parameters<InvokeMap[C]>) => ReturnType<InvokeMap[C]> | Promise<ReturnType<InvokeMap[C]>>
}

export function handleCalls(window: BrowserWindow, handlers: Handlers, log: Log): void {
  for (const channel of INVOKE_CHANNELS) {
    ipcMain.handle(channel, async (event, ...args): Promise<Reply<unknown>> => {
      // Only our own top-level page may call in.
      if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
        return { ok: false, error: { code: 'forbidden', message: 'Not allowed.' } }
      }
      try {
        return { ok: true, value: await (handlers[channel] as (...values: unknown[]) => unknown)(...args) }
      } catch (error) {
        if (error instanceof AppError) return { ok: false, error: { code: error.code, message: error.message } }
        log('ipc', `${channel} failed`, error)
        return { ok: false, error: { code: 'unknown', message: 'Something went wrong. Try again, or restart the app if it keeps happening.' } }
      }
    })
  }
}

export function sender(window: BrowserWindow) {
  return <C extends EventChannel>(channel: C, payload: EventMap[C]): void => {
    if (!window.isDestroyed()) window.webContents.send(channel, payload)
  }
}
