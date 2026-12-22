import { useEffect, useState } from 'react'
import { wouldBeBlack } from '@shared/screenAccess'
import { call } from '@/lib/api'
import { useScenes } from '@/lib/live'
import { useApp } from '@/lib/store'
import { usePermissions } from '@/lib/usePermissions'

/** Runs one action at a time and reports its error. */
function useAction() {
  const { attempt } = useApp()
  const [busy, setBusy] = useState(false)
  const run = async <T>(action: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true)
    const result = await attempt(action)
    setBusy(false)
    return result
  }
  return [busy, run] as const
}

/** Screen access, and whether going without it would make every clip black. The main process refuses to start in that case. */
export function useScreenAccess() {
  const { engine } = useApp()
  const { state, asking, request, openSettings } = usePermissions()
  const scenes = useScenes()
  const scene = scenes?.scenes.find(({ id }) => id === scenes.activeSceneId)
  return {
    blocked: !!state && wouldBeBlack(scene, state.screen) && !engine.clipping && !engine.isFake,
    denied: state?.screen === 'denied',
    asking: asking === 'screen',
    request: () => void request('screen'),
    openSettings: () => openSettings('screen'),
  }
}

/** Clipping, saving and recording as the interface sees them. Everything that offers these uses this, so it behaves the same everywhere. */
export function useCapture() {
  const { engine, openClip, toast } = useApp()
  const screen = useScreenAccess()
  const [switching, runSwitch] = useAction()
  const [saving, runSave] = useAction()
  const [changingRecording, runRecording] = useAction()
  const [shooting, runShot] = useAction()
  const usable = (engine.state === 'ready' || engine.state === 'stopped') && !screen.blocked
  return {
    screen,
    canSwitch: usable && !switching,
    canSave: engine.clipping && !saving,
    canRecord: (usable || engine.recording) && !changingRecording,
    canShoot: usable && !shooting,
    saving,
    setClipping: (on: boolean) => void runSwitch(() => call('engine:setClipping', on)),
    /** Without a length, everything that was kept */
    saveClip: (lastSec?: number) => void runSave(() => call('engine:saveClip', lastSec)),
    screenshot: () => void runShot(() => call('engine:screenshot')),
    addMarker: () => void runShot(async () => {
      const count = await call('engine:addMarker')
      toast({ tone: 'success', message: count === 1 ? 'Moment marked. You will find it in the recording.' : `Moment ${count} marked.` })
    }),
    toggleRecording: async (): Promise<void> => {
      const clip = await runRecording(() => call('engine:setRecording', !engine.recording))
      if (clip) openClip(clip.id)
    },
  }
}

/** Milliseconds since the recording started, counted up once a second. */
export function useRecordingTime(): number {
  const { engine } = useApp()
  const startedAt = engine.recording ? engine.recordingStartedAt : null
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (startedAt === null) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [startedAt])
  return startedAt === null ? 0 : Math.max(0, now - startedAt)
}
