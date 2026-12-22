import { Play } from '@phosphor-icons/react'
import type { Corner } from '@shared/types'
import { IconButton, Slider, Switch } from '@/components/ui'
import saved from '../../../../../resources/sounds/saved.wav?url'
import { useData, useDraft } from './data'
import { Panel, Setting } from './parts'
import { CORNER_NAMES } from './values'

function Sounds() {
  const { now: { settings }, change } = useData()
  const [volume, setVolume] = useDraft(settings.soundVolume, (soundVolume) => change({ soundVolume }))
  const percent = Math.round(volume * 100)
  const play = (): void => {
    const sound = new Audio(saved)
    sound.volume = volume
    void sound.play().catch(() => undefined)
  }
  return (
    <Setting id="playSound" below={settings.playSound && (
      <div className="set-loudness">
        <span>Volume</span>
        <Slider label="Volume of sounds" min={0} max={100} value={percent} onChange={(value) => setVolume(value / 100)} />
        <span className="set-value">{percent}%</span>
        <IconButton label="Hear it" icon={<Play weight="fill" />} onClick={play} />
      </div>
    )}>
      <Switch label="Play sounds" checked={settings.playSound} onChange={(playSound) => change({ playSound })} />
    </Setting>
  )
}

function System() {
  const { now: { settings }, change } = useData()
  return (
    <Setting id="showNotifications">
      <Switch label="System notifications" checked={settings.showNotifications} onChange={(showNotifications) => change({ showNotifications })} />
    </Setting>
  )
}

function OverGame() {
  const { now: { settings }, change } = useData()
  return (
    <Setting id="overlay">
      <Switch label="Message over the game" checked={settings.overlay} onChange={(overlay) => change({ overlay })} />
    </Setting>
  )
}

const CORNERS = Object.keys(CORNER_NAMES) as Corner[]

/** A screen to point at: the message is drawn in the corner where it will be. */
function Where() {
  const { now: { settings }, change } = useData()
  const { overlay, overlayCorner } = settings
  return (
    <Setting id="overlayCorner" wide off={!overlay && 'Turn on the message over the game first.'}>
      <div className="set-corner">
        <div className="set-screen" role="radiogroup" aria-label="Where it appears">
          {CORNERS.map((corner) => (
            <label key={corner} data-corner={corner} data-tip={CORNER_NAMES[corner]}>
              <input type="radio" name="corner" aria-label={CORNER_NAMES[corner]} checked={corner === overlayCorner} onChange={() => change({ overlayCorner: corner })} />
              {corner === overlayCorner && <span>Clip saved</span>}
            </label>
          ))}
        </div>
        <span className="set-soft">{CORNER_NAMES[overlayCorner]}</span>
      </div>
    </Setting>
  )
}

export const NOTICES = { playSound: Sounds, showNotifications: System, overlay: OverGame, overlayCorner: Where }

export function NoticesAside() {
  const { now: { settings } } = useData()
  const ways = [settings.playSound && 'a sound', settings.showNotifications && 'a system notification', settings.overlay && 'a message over the game'].filter((way) => way !== false)
  const list = ways.length > 1 ? `${ways.slice(0, -1).join(', ')} and ${ways.at(-1)}` : ways[0]
  return (
    <>
      <Panel title="When a clip is saved">
        <p className="set-aside-text" role="status">{list ? `You get ${list}.` : 'Nothing tells you. The clip is in the library all the same.'}</p>
      </Panel>
      <Panel title="Always shown">
        <p className="set-aside-text">When a clip is too big for Discord or could not be posted, you get a system notification even with everything here turned off.</p>
      </Panel>
    </>
  )
}
