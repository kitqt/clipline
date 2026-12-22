import { useRef, useState } from 'react'
import { AppWindow, GameController, Monitor } from '@phosphor-icons/react'
import type { SceneCollection, WindowOption } from '@shared/types'
import { Select } from '@/components/ui'
import { call } from '@/lib/api'
import { useCaptureOptions, useScenes } from '@/lib/live'
import { usePreview } from '@/lib/preview'
import { useApp } from '@/lib/store'
import { allowed, type PermissionAccess } from '@/lib/usePermissions'
import { SceneMap } from '../Home/SceneMap'
import { windowLabel } from '../Scenes/model'
import { captureSource, MAIN_DISPLAY, withCaptureSource, type CaptureSource } from './captureLayer'
import { Options, type Option } from './Options'
import { Step, type StepNav } from './Step'

type Pick = 'main' | 'window' | 'game' | `display:${string}`

export function SourceStep({ nav, access }: { nav: StepNav; access: PermissionAccess }) {
  const scenes = useScenes()
  return (
    <Step
      nav={nav} title="What should clips show?"
      intro={<p>The main display suits most people: whatever is on it ends up in the clip. You can add a webcam or build something fancier later, under Scenes.</p>}
    >
      <div className="setup-source">
        <Picture scenes={scenes} />
        <Look scenes={scenes} mayLook={allowed(access.state, 'screen')} />
      </div>
    </Step>
  )
}

function Picture({ scenes }: { scenes: SceneCollection | null }) {
  const { attempt } = useApp()
  const { options } = useCaptureOptions()
  const source = scenes && (captureSource(scenes) ?? MAIN_DISPLAY)

  const displays = options?.displays ?? []
  const windows = options?.windows ?? []
  const main = displays.find((display) => display.primary)

  const save = (next: CaptureSource, name: string): void =>
    void attempt(async () => call('scenes:save', withCaptureSource(await call('scenes:get'), next, name)))
  const saveWindow = ({ id, title, app }: WindowOption): void => save({ kind: 'window', windowId: id }, title || app)
  const choose = (pick: Pick): void => {
    if (pick === 'main') save(MAIN_DISPLAY, 'Whole screen')
    else if (pick === 'game') save({ kind: 'game', windowId: null }, 'Full-screen game')
    else if (pick === 'window') saveWindow(windows[0]!)
    else {
      const display = displays.find(({ id }) => pick === `display:${id}`)!
      save({ kind: 'display', displayId: display.id }, display.name)
    }
  }

  const choices: Option<Pick>[] = [
    { value: 'main', Sign: Monitor, title: 'Main display', hint: main ? `${main.name}, with every app and game on it` : 'Every app and game on it' },
    ...displays.filter((display) => !display.primary).map((display): Option<Pick> => ({ value: `display:${display.id}`, Sign: Monitor, title: display.name, hint: 'Everything on this display' })),
  ]
  if (options?.gameCapture) choices.push({ value: 'game', Sign: GameController, title: 'Whichever game is full screen', hint: 'Only the game, never your desktop or messages' })
  if (options) {
    const chosen = source?.kind === 'window' ? source.windowId : null
    const open = windows.some(({ id }) => id === chosen)
    choices.push({
      value: 'window', Sign: AppWindow, title: 'One window', disabled: windows.length === 0,
      hint: windows.length ? 'Only that window, even if others cover it' : 'Open the window you want first, then come back here',
      extra: chosen !== null && (
        <Select
          label="Window" value={chosen} onChange={(id) => saveWindow(windows.find((window) => window.id === id)!)}
          options={[...(open ? [] : [{ value: chosen, label: 'The window you chose isn’t open' }]), ...windows.map((window) => ({ value: window.id, label: windowLabel(window) }))]}
        />
      ),
    })
  }
  return <Options<Pick> label="What clips show" value={source && pickOf(source, main?.id)} options={choices} onChange={choose} />
}

function pickOf(source: CaptureSource, mainId: string | undefined): Pick {
  if (source.kind !== 'display') return source.kind
  const isMain = MAIN_DISPLAY.kind === 'display' && source.displayId === MAIN_DISPLAY.displayId
  return isMain || source.displayId === mainId ? 'main' : `display:${source.displayId}`
}

/** What clips show right now, as soon as the recorder can say. Until then, a plan of it. */
function Look({ scenes, mayLook }: { scenes: SceneCollection | null; mayLook: boolean }) {
  const { engine } = useApp()
  const stage = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  const live = engine.state === 'ready' && !engine.isFake && mayLook && !failed
  usePreview(stage, live, () => setFailed(true))
  const scene = scenes?.scenes.find(({ id }) => id === scenes.activeSceneId)
  return (
    <figure className="setup-look">
      <div className="setup-look-stage" ref={stage}>{scene && <SceneMap layers={scene.layers} />}</div>
      <figcaption>{live ? 'This is what clips show right now.' : mayLook ? 'This is what clips will show.' : 'Clips stay black until this app may see your screen.'}</figcaption>
    </figure>
  )
}
