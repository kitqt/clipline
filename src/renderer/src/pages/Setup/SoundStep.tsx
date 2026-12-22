import { useEffect, useState, type ReactNode } from 'react'
import { CheckCircle, Microphone, SpeakerHigh } from '@phosphor-icons/react'
import type { AudioLevels } from '@shared/types'
import { Meter } from '@/components/Meter'
import { Button, Select, Switch } from '@/components/ui'
import { on } from '@/lib/api'
import { useAudio, useCaptureOptions } from '@/lib/live'
import { useApp } from '@/lib/store'
import { allowed, type PermissionAccess } from '@/lib/usePermissions'
import { Step, type StepNav } from './Step'

/** About as loud as speech across a room: −34 dB */
const HEARD = 0.43
const DEFAULT_DEVICE = ''

export function SoundStep({ nav, access }: { nav: StepNav; access: PermissionAccess }) {
  const { engine, info } = useApp()
  const { options } = useCaptureOptions()
  const [audio, change] = useAudio()
  const [refused, setRefused] = useState(false)
  const permitted = allowed(access.state, 'microphone')
  const mic = audio?.mic
  const withMic = !!mic && !mic.muted && permitted

  // The switch must match what happens: without permission nothing is recorded, so it is stored as off.
  const pointless = !!mic && !!access.state && !permitted && !mic.muted
  useEffect(() => {
    if (pointless) change('mic', { muted: true })
  }, [pointless, change])

  const include = async (wanted: boolean): Promise<void> => {
    if (wanted && !permitted && !(await access.request('microphone'))) return setRefused(true)
    setRefused(false)
    change('mic', { muted: !wanted })
  }
  const silent = engine.state === 'missing' || engine.state === 'crashed'
  return (
    <Step nav={nav} title="Check the sound" intro={<p>Clips have the sound of your games and apps. Your own voice is up to you.</p>}>
      <section className="setup-panel">
        <div className="setup-line">
          <SpeakerHigh size={20} />
          <div>
            <h2>Computer</h2>
            <p>{options?.systemAudio === false ? 'Recording games and apps needs macOS 13 or newer.' : 'Games, music and voice chat. Always in your clips.'}</p>
          </div>
        </div>
        {options?.systemAudio !== false && !silent && <Level channel="system" quiet="Play some music or a video to see this move." heard="Your computer’s sound comes through." />}
      </section>
      <section className="setup-panel">
        <div className="setup-line">
          <Microphone size={20} />
          <div>
            <h2>My voice</h2>
            <p>Adds your microphone to clips.</p>
          </div>
          <Switch label="Add my voice to clips" checked={withMic} disabled={!mic || access.asking !== null} onChange={(wanted) => void include(wanted)} />
        </div>
        {refused && !permitted && (
          <div className="setup-more">
            <p>Your computer isn’t letting {info.name} use the microphone. Turn it on in your computer’s settings, then try again.</p>
            <Button onClick={() => access.openSettings('microphone')}>Open settings</Button>
          </div>
        )}
        {withMic && (
          <>
            {!silent && <Level key={mic.deviceId} channel="mic" quiet="Say something to see this move. If it stays still, pick another microphone." heard="Your microphone works." />}
            <div className="setup-more">
              <h3>Microphone</h3>
              <Select
                label="Microphone" value={mic.deviceId ?? DEFAULT_DEVICE} onChange={(id) => change('mic', { deviceId: id || null })}
                options={[{ value: DEFAULT_DEVICE, label: 'The one your computer uses' }, ...(options?.microphones ?? []).map(({ id, name }) => ({ value: id, label: name }))]}
              />
            </div>
            <div className="setup-more">
              <h3>Remove fans, keyboards and hiss</h3>
              <Switch label="Remove fans, keyboards and hiss" checked={mic.noiseSuppression} onChange={(noiseSuppression) => change('mic', { noiseSuppression })} />
            </div>
          </>
        )}
      </section>
      {silent && <p className="setup-small">The levels show once the recorder runs. You can check them any time on the Capture page.</p>}
    </Step>
  )
}

/** The level, and a clear answer once something was heard. */
function Level({ channel, quiet, heard }: { channel: keyof AudioLevels; quiet: ReactNode; heard: ReactNode }) {
  const [works, setWorks] = useState(false)
  useEffect(() => {
    if (!works) return on('audio:levels', (levels) => levels[channel] >= HEARD && setWorks(true))
  }, [channel, works])
  return (
    <div className="setup-level">
      <Meter channel={channel} />
      <p role="status">{works ? <><CheckCircle weight="fill" />{heard}</> : quiet}</p>
    </div>
  )
}
