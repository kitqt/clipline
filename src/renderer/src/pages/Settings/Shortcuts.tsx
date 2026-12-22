import type { Hotkeys } from '@shared/types'
import { HotkeyField } from '@/components/HotkeyField'
import { KeyCaps } from '@/components/ui'
import { entryOf, say, type ItemId } from './catalog'
import { useData } from './data'
import { Leap, Panel, Setting } from './parts'

const shortcut = (id: ItemId, name: keyof Hotkeys) =>
  function Shortcut() {
    const { about, now: { settings }, change } = useData()
    return (
      <Setting id={id}>
        <HotkeyField label={say(entryOf(id).title, about)} allowEmpty value={settings.hotkeys[name]} onChange={(keys) => change({ hotkeys: { [name]: keys } })} />
      </Setting>
    )
  }

export const SHORTCUTS = {
  keySaveClip: shortcut('keySaveClip', 'saveClip'),
  keySaveShortClip: shortcut('keySaveShortClip', 'saveShortClip'),
  keyScreenshot: shortcut('keyScreenshot', 'screenshot'),
  keyRecording: shortcut('keyRecording', 'toggleRecording'),
  keyMarker: shortcut('keyMarker', 'addMarker'),
  keyClipping: shortcut('keyClipping', 'toggleClipping'),
  keyMic: shortcut('keyMic', 'toggleMic'),
  keyUploads: shortcut('keyUploads', 'toggleAutoUpload'),
}

export function ShortcutsAside() {
  const { about, scenes } = useData()
  return (
    <>
      <Panel title="Scenes">
        {scenes && scenes.scenes.length > 0 && (
          <ul className="set-list">
            {scenes.scenes.map(({ id, name, hotkey }) => (
              <li key={id}><span className="set-cut">{name}</span>{hotkey ? <KeyCaps accelerator={hotkey} /> : <span className="set-soft">None</span>}</li>
            ))}
          </ul>
        )}
        <p className="set-aside-text">Each scene can have a shortcut that switches to it. <Leap to="scenes">Change them in Scenes</Leap></p>
      </Panel>
      <Panel title="Good to know">
        <p className="set-aside-text">Shortcuts work in every program, also while a game fills the screen. The program in front does not get those keys, so pick ones it does not need.</p>
        {about.platform === 'win32' && <p className="set-aside-text">If a game runs as administrator, shortcuts may not reach {about.name}.</p>}
        {about.platform === 'darwin' && <p className="set-aside-text">F1 to F12 also need the fn key on most Mac keyboards.</p>}
      </Panel>
    </>
  )
}
