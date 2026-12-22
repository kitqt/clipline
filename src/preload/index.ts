import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { EVENT_CHANNELS, INVOKE_CHANNELS, type Bridge, type EventMap } from '@shared/ipc'

const invokable = new Set<string>(INVOKE_CHANNELS)
const listenable = new Set<string>(EVENT_CHANNELS)

const bridge: Bridge = {
  invoke(channel, ...args) {
    if (!invokable.has(channel)) throw new Error(`Unknown channel: ${channel}`)
    return ipcRenderer.invoke(channel, ...args)
  },
  on(channel, listener) {
    if (!listenable.has(channel)) throw new Error(`Unknown event: ${channel}`)
    const handler = (_event: unknown, payload: EventMap[typeof channel]): void => listener(payload)
    ipcRenderer.on(channel, handler)
    return () => void ipcRenderer.removeListener(channel, handler)
  },
  pathOf: (file) => webUtils.getPathForFile(file),
}

contextBridge.exposeInMainWorld('clipline', bridge)
