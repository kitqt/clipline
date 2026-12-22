import problem from '../../../../resources/sounds/problem.wav?url'
import saved from '../../../../resources/sounds/saved.wav?url'
import start from '../../../../resources/sounds/start.wav?url'
import stop from '../../../../resources/sounds/stop.wav?url'
import { call, on } from './api'

const SOUNDS = { saved, problem, start, stop }

/** Plays the short sounds the main process asks for. Works while the window is hidden. */
export function playSounds(): void {
  on('sound:play', async (name) => {
    const { soundVolume } = await call('settings:get')
    const audio = new Audio(SOUNDS[name])
    audio.volume = soundVolume
    await audio.play().catch(() => undefined)
  })
}
