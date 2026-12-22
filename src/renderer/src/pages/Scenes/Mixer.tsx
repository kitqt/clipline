import type { ReactNode } from 'react'
import { GearSix, Microphone, MicrophoneSlash, SpeakerHigh, SpeakerSlash } from '@phosphor-icons/react'
import type { AudioChannel, AudioSettings, CaptureOptions, MicAudio, PermissionKind, Permissions, SystemAudio } from '@shared/types'
import { usePopover } from '@/components/Menu'
import { Meter } from '@/components/Meter'
import { Button, Checkbox, IconButton, Segmented, Slider, Switch } from '@/components/ui'
import { useAudio } from '@/lib/live'
import { useApp } from '@/lib/store'
import { Field, Panel, Picker } from './parts'
import { DEFAULT_GATE_DB, inDecibels, signedDb, soundSummary, toggleApp } from './sound'

const DEFAULT_DEVICE = ''

export function Mixer({ options, permissions, onAsk }: { options: CaptureOptions | null; permissions: Permissions | null; onAsk: (kind: PermissionKind) => void }) {
  const { info } = useApp()
  const [audio, change] = useAudio()
  // Windows cannot be asked from here. It has one switch for all desktop apps, in its own settings.
  const windows = info.platform === 'win32'
  const micBlocked = permissions !== null && (permissions.microphone === 'denied' || permissions.microphone === 'not_asked')
  return (
    <Panel area="mixer" title="Sound">
      {audio && (
        <div className="scenes-strips">
          {options?.systemAudio === false ? (
            <Silent icon={<SpeakerSlash />} name="Computer">Hearing games and apps needs macOS 13 or newer. Update macOS to have them in your clips.</Silent>
          ) : (
            <Strip channel="system" name="Computer" icons={[SpeakerHigh, SpeakerSlash]} settings={audio.system} onChange={(patch) => change('system', patch)} gear={options?.audioApps.length ? <SystemGear audio={audio} options={options} onChange={(patch) => change('system', patch)} /> : null}>
              {/* macOS always records what the computer plays, so there is no device to choose. */}
              {windows && audio.system.apps === null ? (
                <Device name="Speakers or headphones" settings={audio.system} devices={options?.audioOutputs} onChange={(patch) => change('system', patch)} />
              ) : (
                <span className="scenes-strip-about">{soundSummary(audio.system.apps, options)}</span>
              )}
            </Strip>
          )}
          {micBlocked ? (
            <Silent icon={<MicrophoneSlash />} name="Microphone" action={<Button aria-label={windows ? 'Open settings' : 'Allow microphone'} onClick={() => onAsk('microphone')}>{windows ? 'Open settings' : 'Allow'}</Button>}>
              {windows ? 'Windows is blocking it. Turn on access for desktop apps.' : 'Off for this app, so your voice is not in your clips.'}
            </Silent>
          ) : (
            <Strip channel="mic" name="Microphone" icons={[Microphone, MicrophoneSlash]} settings={audio.mic} onChange={(patch) => change('mic', patch)} gear={<MicGear audio={audio} onChange={(patch) => change('mic', patch)} />}>
              <Device name="Microphone device" settings={audio.mic} devices={options?.microphones} onChange={(patch) => change('mic', patch)} />
            </Strip>
          )}
        </div>
      )}
    </Panel>
  )
}

/** Words instead of a strip, for a channel that cannot be heard at all */
function Silent({ icon, name, action, children }: { icon: ReactNode; name: string; action?: ReactNode; children: string }) {
  return (
    <div className="scenes-strip" data-silent="">
      <header>{icon}<h3>{name}</h3>{action}</header>
      <p>{children}</p>
    </div>
  )
}

function Device({ name, settings, devices = [], onChange }: { name: string; settings: AudioChannel; devices?: { id: string; name: string }[]; onChange: (patch: Partial<AudioChannel>) => void }) {
  return (
    <Picker
      label={name} value={settings.deviceId ?? DEFAULT_DEVICE} missing="Not connected"
      choices={[{ id: DEFAULT_DEVICE, label: 'Default device' }, ...devices.map((device) => ({ id: device.id, label: device.name }))]}
      onChange={(chosen) => onChange({ deviceId: chosen || null })}
    />
  )
}

const SCALE = ['−60', '−50', '−40', '−30', '−20', '−10', '0']

function Strip({ channel, name, icons: [OnIcon, OffIcon], settings: { volume, muted }, gear, children, onChange }: {
  channel: keyof AudioSettings
  name: string
  icons: [typeof Microphone, typeof Microphone]
  settings: AudioChannel
  gear: ReactNode
  /** Where the sound comes from */
  children: ReactNode
  onChange: (patch: Partial<AudioChannel>) => void
}) {
  const { settings } = useApp()
  const percent = Math.round(volume * 100)
  return (
    <div className="scenes-strip" data-muted={muted || undefined} role="group" aria-label={name}>
      <header>
        <h3>{name}</h3>
        {children}
        {gear}
      </header>
      <div className="scenes-scale">
        <Meter channel={channel} />
        <div aria-hidden="true">{SCALE.map((db) => <span key={db}>{db}</span>)}</div>
      </div>
      <div className="scenes-fader">
        <IconButton label={muted ? `Turn ${name.toLowerCase()} sound on` : `Mute ${name.toLowerCase()}`} aria-pressed={muted} data-tone={muted ? 'danger' : 'quiet'} icon={muted ? <OffIcon weight="fill" /> : <OnIcon />} onClick={() => onChange({ muted: !muted })} />
        <Slider label={`${name} volume`} min={0} max={100} value={percent} onChange={(value) => onChange({ volume: value / 100, muted: false })} />
        <span className="scenes-fader-value">{muted ? 'Muted' : settings.advanced ? inDecibels(volume) : `${percent}%`}</span>
      </div>
    </div>
  )
}

/* ---------- Behind the gears ---------- */

function Gear({ label, children }: { label: string; children: ReactNode }) {
  const { open, popover, isOpen } = usePopover(label, () => <div className="scenes-gear">{children}</div>, 'end')
  return (
    <>
      <IconButton label={label} icon={<GearSix />} aria-haspopup="dialog" aria-expanded={isOpen} onClick={open} />
      {popover}
    </>
  )
}

function SystemGear({ audio, options, onChange }: { audio: AudioSettings; options: CaptureOptions; onChange: (patch: Partial<SystemAudio>) => void }) {
  const { apps } = audio.system
  // A program that is closed right now is still chosen, so it stays in the list.
  const closed = (apps ?? []).filter((id) => !options.audioApps.some((app) => app.id === id)).map((id) => ({ id, name: `${id} (not open)` }))
  return (
    <Gear label="Computer sound options">
      <h2>Computer sound</h2>
      <Segmented
        label="Which sound is in your clips" value={apps ? 'some' : 'all'} options={[{ value: 'all', label: 'Everything' }, { value: 'some', label: 'Chosen programs' }]}
        onChange={(which) => onChange({ apps: which === 'all' ? null : (apps ?? []) })}
      />
      {apps ? (
        <>
          <ul className="scenes-apps">
            {[...options.audioApps, ...closed].map(({ id, name }) => (
              <li key={id}><Checkbox label={name} checked={apps.includes(id)} onChange={(on) => onChange({ apps: toggleApp(apps, id, on) })} /></li>
            ))}
          </ul>
          <p>{apps.length ? 'Everything else on your computer stays out of your clips.' : 'Choose at least one, or your clips have no computer sound.'}</p>
        </>
      ) : (
        <p>Games, music, calls and everything else your computer plays.</p>
      )}
    </Gear>
  )
}

function MicGear({ audio, onChange }: { audio: AudioSettings; onChange: (patch: Partial<MicAudio>) => void }) {
  const { settings } = useApp()
  const { noiseSuppression, leveling, gainDb, gateDb, delayMs } = audio.mic
  return (
    <Gear label="Microphone options">
      <h2>Microphone</h2>
      <Option title="Remove background noise" about="Fans, keyboards and hiss" checked={noiseSuppression} onChange={(on) => onChange({ noiseSuppression: on })} />
      <Option title="Even out my voice" about="Quiet words get louder, shouting does not distort" checked={leveling} onChange={(on) => onChange({ leveling: on })} />
      {settings.advanced && (
        <>
          <hr />
          <Field label="Gain" value={signedDb(gainDb)}><Slider label="Gain" min={-20} max={30} value={gainDb} onChange={(value) => onChange({ gainDb: value })} /></Field>
          <Field label="Delay" value={`${delayMs} ms`}><Slider label="Delay" min={0} max={1000} step={10} value={delayMs} onChange={(value) => onChange({ delayMs: value })} /></Field>
          <Option title="Noise gate" about="Silent until you speak louder than this" checked={gateDb !== null} onChange={(on) => onChange({ gateDb: on ? DEFAULT_GATE_DB : null })} />
          {gateDb !== null && <Field label="Opens at" value={signedDb(gateDb)}><Slider label="Opens at" min={-70} max={-20} value={gateDb} onChange={(value) => onChange({ gateDb: value })} /></Field>}
        </>
      )}
    </Gear>
  )
}

function Option({ title, about, checked, onChange }: { title: string; about: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="scenes-option">
      <div>
        <h3>{title}</h3>
        <p>{about}</p>
      </div>
      <Switch label={title} checked={checked} onChange={onChange} />
    </div>
  )
}
