// What clips show: a screen, one window or a scene, chosen by its picture. Much like sharing a screen in Discord.
import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import { AppWindow, CaretDown, CheckCircle, Eye, Monitor, Stack } from '@phosphor-icons/react'
import { PRIMARY_DISPLAY } from '@shared/constants'
import { findWindow } from '@shared/scenes'
import type { DisplayOption, QuickSource, SceneCollection, WindowOption } from '@shared/types'
import { usePopover } from '@/components/Menu'
import { Button } from '@/components/ui'
import { call } from '@/lib/api'
import { useCaptureOptions } from '@/lib/live'
import { useApp } from '@/lib/store'
import { allowed, usePermissions } from '@/lib/usePermissions'
import { appName } from '../Scenes/model'
import { firstWindows, isShown } from './home'
import { SceneMap } from './SceneMap'
import './Source.css'

export const WHOLE_SCREEN: QuickSource = { name: 'Whole screen', source: { kind: 'display', displayId: PRIMARY_DISPLAY } }

export function Source({ scenes }: { scenes: SceneCollection | null }) {
  const { open, popover, isOpen } = usePopover('What clips show', (close) => scenes && <Choices scenes={scenes} close={close} />, 'end', '.home-panel')
  const scene = scenes?.scenes.find(({ id }) => id === scenes.activeSceneId)
  const quick = scenes?.quick
  const Sign = !quick ? Stack : quick.source.kind === 'display' ? Monitor : AppWindow
  const name = quick?.name ?? scene?.name ?? ''
  const about = quick ? undefined : `Scene with ${scene?.layers.filter((layer) => layer.visible).map((layer) => layer.name).join(', ') || 'nothing in it'}`
  return (
    <div className="home-fact">
      <Monitor />
      <div><h3>Source</h3></div>
      <button
        type="button" className="btn home-value home-source" data-tone="quiet" aria-label={`Source: ${name}. Change`} data-tip={about} aria-haspopup="dialog" aria-expanded={isOpen}
        disabled={!scenes} onClick={open}
      >
        <Sign />
        <span>{name}</span>
        <CaretDown weight="bold" />
      </button>
      {popover}
    </div>
  )
}

/** Moves between the choices like a list, in both directions. */
function onKeyDown(event: KeyboardEvent<HTMLElement>): void {
  const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
  if (!by) return
  const tiles = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')]
  const at = tiles.indexOf(document.activeElement as HTMLElement)
  event.preventDefault()
  tiles.at((at + by) % tiles.length)?.focus()
}

function Choices({ scenes, close }: { scenes: SceneCollection; close: () => void }) {
  const { attempt, go, info, engine } = useApp()
  const { options } = useCaptureOptions()
  const { state: permissions, asking, request, openSettings } = usePermissions()
  const pictures = useThumbnails(options !== null)
  const [all, setAll] = useState(false)
  const maySee = engine.isFake || !permissions || allowed(permissions, 'screen')
  const broken = engine.state === 'crashed' || engine.state === 'missing'

  const pick = (action: () => Promise<unknown>) => (): void => {
    close()
    void attempt(action)
  }
  const show = (quick: QuickSource) => pick(() => call('scenes:showSource', quick))
  const many = (options?.displays.length ?? 0) > 1
  const displayTile = (display: DisplayOption): ReactNode => {
    const name = !display.primary ? display.name : many ? 'Main screen' : WHOLE_SCREEN.name
    return (
      <Tile
        key={display.id} name={name} about={`${display.primary ? `${display.name}, ` : ''}${display.width} × ${display.height}`} checked={isShown(scenes.quick, display)}
        picture={pictures[display.id]} empty={<Monitor />}
        onChoose={show({ name, source: { kind: 'display', displayId: display.primary ? PRIMARY_DISPLAY : display.id } })}
      />
    )
  }
  const chosen = scenes.quick?.source.kind === 'window' ? findWindow(options?.windows ?? [], scenes.quick.source.windowId) : undefined
  const windows = options?.windows ?? []
  const listed = all ? windows : firstWindows(windows, chosen)
  const windowTile = (window: WindowOption): ReactNode => {
    const app = appName(window)
    const name = window.title.trim() || app
    return (
      <Tile
        key={window.id} name={name} about={app !== name ? app : 'Only this window'} checked={window === chosen} picture={pictures[window.id]} empty={<AppWindow />}
        onChoose={show({ name, source: { kind: 'window', windowId: window.id } })}
      />
    )
  }
  return (
    <div className="source">
      <div className="source-list" role="radiogroup" aria-label="What clips show" onKeyDown={onKeyDown}>
        {!maySee ? (
          <div className="source-ask">
            <p>To choose a screen or a window, let {info.name} see your screen.</p>
            <Button tone="primary" icon={<Eye />} disabled={asking === 'screen'} onClick={() => (permissions?.screen === 'denied' ? openSettings('screen') : void request('screen'))}>
              {permissions?.screen === 'denied' ? 'Open System Settings' : 'Allow screen recording'}
            </Button>
          </div>
        ) : broken ? (
          <p className="source-none">Screens and windows are listed here once the recorder runs again.</p>
        ) : (
          <>
            <Group title="Screens">{options ? options.displays.map(displayTile) : <Waiting count={1} />}</Group>
            <Group title="Windows" more={listed.length < windows.length && <button type="button" onClick={() => setAll(true)}>Show all {windows.length}</button>}>
              {!options ? <Waiting count={2} /> : listed.length ? listed.map(windowTile) : <p className="source-none">No window is open. Open the one you want, then look here again.</p>}
            </Group>
          </>
        )}
        <Group title="Scenes" more={<button type="button" onClick={() => { close(); go('scenes') }}>Edit scenes</button>}>
          {scenes.scenes.map((scene) => (
            <Tile
              key={scene.id} name={scene.name} about={scene.layers.filter((layer) => layer.visible).map((layer) => layer.name).join(', ') || 'Empty'}
              checked={!scenes.quick && scene.id === scenes.activeSceneId} empty={<SceneMap layers={scene.layers} />} onChoose={pick(() => call('scenes:activate', scene.id))}
            />
          ))}
        </Group>
      </div>
    </div>
  )
}

/** They take a moment, so the choices are there first. Without them, the names still do. */
function useThumbnails(ready: boolean): Record<string, string> {
  const [pictures, setPictures] = useState<Record<string, string>>({})
  useEffect(() => {
    if (ready) void call('engine:thumbnails').then(setPictures, () => undefined)
  }, [ready])
  return pictures
}

function Group({ title, more, children }: { title: string; more?: ReactNode; children: ReactNode }) {
  return (
    <section className="source-group">
      <header><h3>{title}</h3>{more}</header>
      <div>{children}</div>
    </section>
  )
}

function Tile({ name, about, checked, picture, empty, onChoose }: {
  name: string; about: string; checked: boolean; picture?: string; empty: ReactNode; onChoose: () => void
}) {
  return (
    <button type="button" role="radio" className="source-tile" aria-checked={checked} aria-label={`${name}, ${about}`} data-autofocus={checked || undefined} onClick={onChoose}>
      <span className="source-picture">
        {picture ? <img src={picture} alt="" draggable={false} /> : empty}
        {checked && <CheckCircle className="source-check" weight="fill" />}
      </span>
      <strong>{name}</strong>
      <small>{about}</small>
    </button>
  )
}

const Waiting = ({ count }: { count: number }): ReactNode =>
  Array.from({ length: count }, (_, index) => <div key={index} className="source-tile" aria-hidden="true"><span className="source-picture" /><strong>&nbsp;</strong><small>&nbsp;</small></div>)
