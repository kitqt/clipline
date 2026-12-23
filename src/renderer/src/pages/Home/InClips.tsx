// What ends up in a clip: the scene, what it shows, and the two sounds with their levels.
import type { ReactNode } from 'react'
import { GearSix, Microphone, MicrophoneSlash, SpeakerHigh, SpeakerSlash, Warning, type Icon } from '@phosphor-icons/react'
import type { CaptureOptions, PermissionKind, Scene } from '@shared/types'
import { Meter } from '@/components/Meter'
import { Button, IconButton, Slider } from '@/components/ui'
import { call } from '@/lib/api'
import { useAudio, useCaptureOptions } from '@/lib/live'
import { useApp } from '@/lib/store'
import { allowed, usePermissions } from '@/lib/usePermissions'
import { layerProblem, type LayerProblem } from './home'
import type { Picture } from './LiveView'
import { WHOLE_SCREEN } from './Source'

interface Props {
  scene: Scene | undefined
  /** The scene is only a screen or window picked on this page */
  quick: boolean
  picture: Picture
}

/** Asking which devices there are would start the recorder, so that is only done while it runs. */
export function InClips(props: Props) {
  const { engine } = useApp()
  return engine.state === 'ready' ? <Checked {...props} /> : <Panel {...props} options={null} />
}

function Checked(props: Props) {
  const { options } = useCaptureOptions()
  return <Panel {...props} options={options} />
}

function Panel({ scene, quick, picture, options }: Props & { options: CaptureOptions | null }) {
  const { go, info, attempt } = useApp()
  const { state: permissions, request, openSettings } = usePermissions()
  const [audio, change] = useAudio()
  // From the back to the front, the way people describe a picture.
  const shown = (scene?.layers ?? []).filter((layer) => layer.visible).toReversed()
  const problem = shown.map((layer) => layerProblem(layer, options, permissions)).find((found) => found !== null)
  const allow = async (kind: PermissionKind): Promise<void> => {
    if (permissions?.[kind] === 'denied') openSettings(kind)
    else await request(kind)
  }
  const micAllowed = !permissions || allowed(permissions, 'microphone')
  return (
    <section className="home-panel home-mixer" aria-labelledby="home-in">
      <header className="home-panel-head">
        <h2 id="home-in">Audio mixer</h2>
        <IconButton label="Open sound settings" icon={<GearSix />} onClick={() => go('settings', 'sound')} />
      </header>
      {problem && picture.view !== 'no_screen' && (
        <Fix problem={problem} allow={allow} way={quick ? 'Use whole screen' : 'Fix it'} fix={() => (quick ? void attempt(() => call('scenes:showSource', WHOLE_SCREEN)) : go('scenes'))} />
      )}
      <Sound name="System audio" volume={audio?.system.volume} onVolume={volume => change('system', { volume })} label="computer sound" icons={[SpeakerHigh, SpeakerSlash]} muted={!!audio?.system.muted} onMute={(muted) => change('system', { muted })}>
        {options?.systemAudio === false ? <p>Needs macOS 13 or newer</p> : audio?.system.muted ? <p>Not in your clips</p> : <Meter channel="system" />}
      </Sound>
      <Sound
        name="Microphone" volume={audio?.mic.volume} onVolume={volume => change('mic', { volume })} label="your microphone" icons={[Microphone, MicrophoneSlash]} muted={!!audio?.mic.muted}
        onMute={(muted) => {
          change('mic', { muted })
          if (!muted && permissions?.microphone === 'not_asked') void request('microphone')
        }}
      >
        {audio?.mic.muted ? <p>Not in your clips</p> : micAllowed ? <Meter channel="mic" /> : (
          <>
            <p data-tone="warn">Not allowed</p>
            <Button onClick={() => void allow('microphone')}>{info.platform === 'win32' || permissions?.microphone === 'denied' ? 'Open settings' : 'Allow'}</Button>
          </>
        )}
      </Sound>
    </section>
  )
}

function Sound({ volume, onVolume, name, label, icons: [OnSign, OffSign], muted, onMute, children }: {
  volume?: number
  onVolume: (value: number) => void
  name: string
  label: string
  icons: [Icon, Icon]
  muted: boolean
  onMute: (muted: boolean) => void
  children: ReactNode
}) {
  return (
    <div className="home-in" data-muted={muted || undefined}>
      <IconButton label={muted ? `Put ${label} back in clips` : `Leave ${label} out of clips`} aria-pressed={muted} icon={muted ? <OffSign /> : <OnSign />} onClick={() => onMute(!muted)} />
      <h3>{name}</h3>
      <div className="home-in-level">{children}</div>
      {volume !== undefined && <output>{Math.round(volume * 100)}%</output>}
      {volume !== undefined && <Slider label={name + ' volume'} value={Math.round(volume * 100)} min={0} max={100} onChange={v => onVolume(v / 100)} />}
    </div>
  )
}

function Fix({ problem: { text, allow: kind }, allow, way, fix }: { problem: LayerProblem; allow: (kind: PermissionKind) => Promise<void>; way: string; fix: () => void }) {
  return (
    <div className="home-in-problem" role="status">
      <Warning weight="fill" />
      <p>{text}</p>
      <Button onClick={() => (kind ? void allow(kind) : fix())}>{kind ? 'Allow' : way}</Button>
    </div>
  )
}
