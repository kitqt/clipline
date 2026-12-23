import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowsInCardinal, ArrowUUpLeft, ArrowUUpRight, CornersOut, Crop as CropIcon, DotsThree, Eye, EyeSlash, FrameCorners, LockSimple, LockSimpleOpen, Plus, Stack, Warning,
} from '@phosphor-icons/react'
import { wouldBeBlack } from '@shared/screenAccess'
import type { EngineStatus, Layer, LayerSource, PermissionKind, Rect, Scene } from '@shared/types'
import { HotkeyField } from '@/components/HotkeyField'
import { anchorOf, Popover, useMenu, usePopover, type Anchor, type MenuEntry } from '@/components/Menu'
import { Button, Dialog, IconButton, PageHead, Segmented } from '@/components/ui'
import { call } from '@/lib/api'
import { useCaptureOptions } from '@/lib/live'
import { useApp } from '@/lib/store'
import { usePermissions } from '@/lib/usePermissions'
import { NewLayer, NewScene } from './Add'
import type { EditorState, SceneEditor } from './editor'
import { align, coversStage, fillStage, fitStage, nudge } from './geometry'
import { measureText, useSceneEditor } from './hooks'
import { KIND_ICONS } from './icons'
import { Mixer } from './Mixer'
import {
  activeScene, addLayer, addScene, changeText, cropLayer, duplicateScene, homeRect, KIND_LABELS, moveLayer, moveScene, pasteLayer, placeLayer, removeLayer,
  removeScene, shapeLayer, shapeRatio, sourceProblem, updateLayer, updateScene, type Starter,
} from './model'
import { Panel, RowList, useKeyText } from './parts'
import { LayerProperties, SceneProperties } from './Properties'
import { Stage, type Drag } from './Stage'
import './scenes.css'

export function ScenesPage() {
  const loaded = useSceneEditor()
  return loaded && <Editor editor={loaded.editor} state={loaded.state} />
}

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type === 'text')

/** Copied layers can be pasted into any scene, also after a visit to another page. */
const clipboard: { layer: Layer | null } = { layer: null }

function Editor({ editor, state }: { editor: SceneEditor; state: EditorState }) {
  const { engine, info, attempt } = useApp()
  const { options, refresh } = useCaptureOptions()
  const { state: permissions = null, request, openSettings } = usePermissions()
  const keys = useKeyText()
  const { collection, canUndo, canRedo } = state
  const scene = activeScene(collection)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<Scene | null>(null)
  const [shortcut, setShortcut] = useState<{ sceneId: string; anchor: Anchor } | null>(null)
  const [menuSceneId, setMenuSceneId] = useState<string | null>(null)
  const [view, setView] = useState<'live' | 'arrange'>('live')
  const [cropping, setCropping] = useState(false)
  const [linked, setLinked] = useState(true)
  const [pictureFailed, setPictureFailed] = useState(false)
  const stage = useRef<{ cancelDrag: () => boolean; element: HTMLElement | null }>(null)

  const layers = drag ? scene.layers.map((layer) => (layer.id === drag.id ? { ...layer, ...drag.patch } : layer)) : scene.layers
  const selected = layers.find((layer) => layer.id === selectedId) ?? null
  const movable = selected !== null && !selected.locked
  // Letters that fill the stage would mostly be outside it.
  const canFill = movable && selected.source.kind !== 'text'
  const canCrop = movable && selected.visible && selected.source.kind !== 'text' && selected.source.kind !== 'color'
  useEffect(() => setCropping(false), [selectedId, canCrop, scene.id])

  const noScreen = !engine.isFake && permissions !== null && wouldBeBlack(scene, permissions.screen)
  // Then clips show something else, and so would the live picture.
  const { quick } = collection
  const canShowPicture = engine.state === 'ready' && !engine.isFake && !pictureFailed && !noScreen && !quick
  useEffect(() => setPictureFailed(false), [engine.state])

  /* ---------- Layers ---------- */

  const change = (layerId: string, patch: Partial<Layer>, tag: string | null = null): void =>
    editor.change((all) => updateLayer(all, scene.id, layerId, patch), tag)
  const place = (layer: Layer, rect: Rect, tag: string | null = null): void => change(layer.id, placeLayer(layer, rect), tag)
  const reorder = (layerId: string, to: number): void => editor.change((all) => moveLayer(all, scene.id, layerId, to))
  const step = (by: number): void => {
    if (selected) reorder(selected.id, scene.layers.findIndex(({ id }) => id === selected.id) + by)
  }
  const remove = (layer: Layer): void => {
    const index = scene.layers.findIndex(({ id }) => id === layer.id)
    editor.change((all) => removeLayer(all, scene.id, layer.id))
    setSelectedId((scene.layers[index + 1] ?? scene.layers[index - 1])?.id ?? null)
  }
  const insert = (make: (all: typeof collection) => { collection: typeof collection; layerId: string }): void => {
    let added = ''
    editor.change((all) => {
      const result = make(all)
      added = result.layerId
      return result.collection
    })
    setSelectedId(added)
  }
  const askForCamera = (wanted: boolean): void => {
    if (wanted && permissions?.camera === 'not_asked') void request('camera')
  }
  const add = (source: LayerSource): void => {
    insert((all) => addLayer(all, scene.id, source, options, measureText))
    askForCamera(source.kind === 'webcam')
  }
  const copy = (): void => void (selected && (clipboard.layer = selected))
  const paste = (layer: Layer | null): void => void (layer && insert((all) => pasteLayer(all, scene.id, layer)))
  const chooseImage = async (layer: Layer): Promise<void> => {
    const path = await attempt(() => call('scenes:chooseImage'))
    if (path) change(layer.id, { source: { kind: 'image', path } })
  }
  const allow = async (kind: PermissionKind): Promise<void> => {
    if (permissions?.[kind] === 'denied') openSettings(kind)
    else await request(kind)
  }

  /* ---------- Scenes ---------- */

  const choose = (sceneId: string): void => {
    if (sceneId !== scene.id) setDrag(null)
    editor.activate(sceneId)
    setSelectedId(null)
  }
  const start = (starter: Starter): void => {
    editor.change((all) => addScene(all, starter, options, measureText))
    setSelectedId(null)
    setRenaming(activeScene(editor.getState().collection).id)
    askForCamera(starter.kind === 'game' && !!options?.cameras.length)
  }
  const deleteScene = (sceneId: string): void => {
    editor.change((all) => removeScene(all, sceneId))
    setDeleting(null)
    if (sceneId === scene.id) setSelectedId(null)
  }
  /** Empty scenes go at once; the others after a question. */
  const askToDelete = (sceneId: string): boolean => {
    const target = collection.scenes.find(({ id }) => id === sceneId)
    if (!target || collection.scenes.length === 1) return false
    if (target.layers.length === 0) deleteScene(sceneId)
    else setDeleting(target)
    return target.layers.length === 0
  }

  /* ---------- Menus ---------- */

  const placeSelected = (rect: (layer: Layer) => Rect) => () => void (selected && place(selected, rect(selected)))
  const fit = placeSelected((layer) => fitStage(shapeRatio(layer, options)))
  const fill = placeSelected((layer) => fillStage(shapeRatio(layer, options)))
  const centre = placeSelected((layer) => align(align(layer.rect, 'centre'), 'middle'))
  const pasteItem: MenuEntry = { label: 'Paste', hint: keys('CommandOrControl+V'), disabled: !clipboard.layer, onSelect: () => paste(clipboard.layer) }
  const layerMenu = useMenu(selected ? selected.name : 'Stage', (): MenuEntry[] => {
    if (!selected) return [pasteItem]
    const index = scene.layers.findIndex(({ id }) => id === selected.id)
    const last = scene.layers.length - 1
    return [
      { label: 'Rename', hint: keys('F2'), onSelect: () => setRenaming(selected.id) },
      { label: 'Duplicate', hint: keys('CommandOrControl+D'), onSelect: () => paste(selected) },
      { label: 'Copy', hint: keys('CommandOrControl+C'), onSelect: copy },
      pasteItem,
      'line',
      { label: 'Fit to the picture', disabled: !movable, onSelect: fit },
      { label: 'Fill the picture', disabled: !canFill, onSelect: fill },
      { label: 'Centre', disabled: !movable, onSelect: centre },
      canCrop && { label: 'Crop', onSelect: () => setCropping(true) },
      'line',
      { label: 'Bring forward', hint: keys('Alt+Up'), disabled: index === 0, onSelect: () => step(-1) },
      { label: 'Send back', hint: keys('Alt+Down'), disabled: index === last, onSelect: () => step(1) },
      'line',
      { label: selected.visible ? 'Hide' : 'Show', onSelect: () => change(selected.id, { visible: !selected.visible }) },
      { label: selected.locked ? 'Unlock' : 'Lock in place', onSelect: () => change(selected.id, { locked: !selected.locked }) },
      'line',
      { label: 'Remove', hint: keys('Backspace'), danger: true, disabled: selected.locked, onSelect: () => remove(selected) },
    ]
  })
  const menuScene = collection.scenes.find(({ id }) => id === menuSceneId) ?? scene
  const sceneMenu = useMenu(menuScene.name, (): MenuEntry[] => {
    const { id } = menuScene
    const index = collection.scenes.indexOf(menuScene)
    const move = (to: number) => () => editor.change((all) => moveScene(all, id, to))
    return [
      { label: 'Rename', hint: keys('F2'), onSelect: () => setRenaming(id) },
      {
        label: menuScene.hotkey ? 'Change shortcut' : 'Set a shortcut', hint: menuScene.hotkey && keys(menuScene.hotkey),
        onSelect: () => setShortcut({ sceneId: id, anchor: anchorOf(document.querySelector(`[data-row="${id}"]`)!) }),
      },
      { label: 'Duplicate', onSelect: () => (editor.change((all) => duplicateScene(all, id)), setSelectedId(null)) },
      'line',
      { label: 'Move up', hint: keys('Alt+Up'), disabled: index === 0, onSelect: move(index - 1) },
      { label: 'Move down', hint: keys('Alt+Down'), disabled: index === collection.scenes.length - 1, onSelect: move(index + 1) },
      'line',
      { label: 'Delete', hint: keys('Backspace'), danger: true, disabled: collection.scenes.length === 1, onSelect: () => void askToDelete(id) },
    ]
  })
  const newScene = usePopover('New scene', (close) => (
    <NewScene options={options} refresh={refresh} onAdd={(starter) => { close(); start(starter) }} />
  ))
  const newLayer = usePopover('Add a layer', (close) => (
    <NewLayer options={options} refresh={refresh} onAdd={(source) => { close(); add(source) }} />
  ))

  useKeys((event) => {
    if (deleting || shortcut) return
    const { target, key } = event
    if ((event.metaKey || event.ctrlKey) && !event.altKey) {
      const letter = key.toLowerCase()
      const run = {
        z: () => (event.shiftKey ? editor.redo() : editor.undo()), y: () => editor.redo(),
        c: selected && copy, v: clipboard.layer && (() => paste(clipboard.layer)), d: selected && (() => paste(selected)),
      }[letter]
      if (!run || isTyping(target)) return
      event.preventDefault()
      return run()
    }
    if (target !== document.body && target !== stage.current?.element) return
    if (key === 'Escape') return stage.current?.cancelDrag() ? undefined : cropping ? setCropping(false) : setSelectedId(null)
    if (key === 'F2' && selected) return setRenaming(selected.id)
    const arrow = ARROWS[key]
    if (arrow && selected && event.altKey) {
      event.preventDefault()
      return step(arrow[1])
    }
    if (!selected || selected.locked) return
    if (arrow) {
      event.preventDefault()
      const far = event.shiftKey ? 10 : 1
      change(selected.id, { rect: nudge(selected.rect, arrow[0] * far, arrow[1] * far) }, `nudge ${selected.id}`)
    } else if (key === 'Delete' || key === 'Backspace') {
      event.preventDefault()
      remove(selected)
    }
  })

  const showPicture = canShowPicture && view === 'live' && !deleting
  return (
    <div className="scenes">
      <PageHead title="Scenes">
        {quick ? (
          <>
            <p className="scenes-live">Clips show <strong>{quick.name}</strong> right now, not a scene.</p>
            <Button onClick={() => choose(scene.id)}>Use this scene</Button>
          </>
        ) : canShowPicture ? (
          <>
            <p className="scenes-live">Active scene · <strong>{scene.name}</strong></p>
            <Segmented label="What the stage shows" value={view} onChange={setView} options={[{ value: 'live', label: 'Live preview' }, { value: 'arrange', label: 'Arrange' }]} />
          </>
        ) : noScreen ? (
          <>
            <p className="scenes-problem"><Warning weight="fill" />{info.name} is not allowed to see your screen, so clips would be black.</p>
            <Button onClick={() => void allow('screen')}>{permissions.screen === 'denied' ? 'Open System Settings' : 'Allow screen recording'}</Button>
          </>
        ) : (
          <NoPicture engine={engine} failed={pictureFailed} onRestart={() => void attempt(() => call('engine:restart'))} />
        )}
      </PageHead>

      <div className="scenes-canvas" data-area="stage">
        <Stage
          ref={stage} layers={layers} selected={selected} options={options} picture={showPicture} cropping={cropping} linked={linked} drag={drag}
          onDrag={setDrag} onSelect={setSelectedId} onMenu={layerMenu.open} onPictureFail={useCallback(() => setPictureFailed(true), [])}
          onDrop={({ id, patch }) => {
            change(id, patch)
            editor.flush() // so the live picture comes back with the layer already in its new place
          }}
        >
          <p>{scene.layers.length === 0 ? 'This scene is empty, so clips would be black.' : 'Every layer is hidden, so clips would be black.'}</p>
          {scene.layers.length === 0 && <Button icon={<Plus />} onClick={newLayer.open}>Add a layer</Button>}
        </Stage>
      </div>

      {/* Below the stage, because the live picture would hide the tooltips of anything above it. */}
      <div className="scenes-tools" data-area="tools" role="toolbar" aria-label="Stage">
        <IconButton label={`Undo (${keys('CommandOrControl+Z')})`} icon={<ArrowUUpLeft />} disabled={!canUndo} onClick={() => editor.undo()} />
        <IconButton label={`Redo (${keys('CommandOrControl+Shift+Z')})`} icon={<ArrowUUpRight />} disabled={!canRedo} onClick={() => editor.redo()} />
        <span className="scenes-split" />
        <IconButton label="Fit: as large as possible, with all of it in the picture" icon={<FrameCorners />} disabled={!movable} onClick={fit} />
        <IconButton label="Fill: large enough to leave no empty edges" icon={<CornersOut />} disabled={!canFill} onClick={fill} />
        <IconButton label="Centre" icon={<ArrowsInCardinal />} disabled={!movable} onClick={centre} />
        <IconButton label={cropping ? 'Done cropping (Esc)' : 'Crop: pull the edges to cut parts off'} aria-pressed={cropping} icon={<CropIcon />} disabled={!canCrop} onClick={() => setCropping(!cropping)} />
        <span className="scenes-split" />
        <p>{hint(selected, cropping, showPicture)}</p>
        {selected && <output aria-live="off">{selected.rect.width} × {selected.rect.height}<span>{selected.rect.x}, {selected.rect.y}</span></output>}
      </div>

      <Panel area="scenes" title="Scenes" actions={<IconButton label="New scene" icon={<Plus />} aria-haspopup="dialog" aria-expanded={newScene.isOpen} onClick={newScene.open} />}>
        <RowList
          label="Scenes" chosenId={scene.id} renamingId={renaming} chooseWithArrows={false} moreButton
          rows={collection.scenes.map((item) => {
            const live = item.id === scene.id && !quick
            return {
              id: item.id, name: item.name, icon: <Stack weight={live ? 'fill' : 'regular'} />, tip: live ? 'This scene is in your clips' : 'Click to use it in your clips',
              label: `${item.name}, ${item.layers.length === 1 ? '1 layer' : `${item.layers.length} layers`}`,
              end: () => item.hotkey && <span className="scenes-row-keys">{keys(item.hotkey)}</span>,
            }
          })}
          onChoose={choose} onRenaming={setRenaming} onRename={(id, name) => editor.change((all) => updateScene(all, id, { name }))}
          onMove={(id, to) => editor.change((all) => moveScene(all, id, to))} onRemove={askToDelete}
          onMenu={(event, id) => {
            setMenuSceneId(id)
            sceneMenu.open(event)
          }}
        />
      </Panel>

      <Panel
        area="layers" title="Layers"
        actions={
          <>
            {selected && <IconButton label={`More for ${selected.name}`} icon={<DotsThree weight="bold" />} aria-haspopup="menu" aria-expanded={layerMenu.isOpen} onClick={layerMenu.open} />}
            <IconButton label="Add a layer" icon={<Plus />} aria-haspopup="dialog" aria-expanded={newLayer.isOpen} onClick={newLayer.open} />
          </>
        }
      >
        {scene.layers.length === 0 && <p className="scenes-none">No layers yet. Add what your clips should show.</p>}
        <RowList
          label="Layers, front to back" chosenId={selected?.id ?? null} renamingId={renaming} chooseWithArrows
          rows={layers.map((layer, index) => layerRow(layer, `${index + 1} of ${layers.length}`, sourceProblem(layer.source, options), change))}
          onChoose={setSelectedId} onRenaming={setRenaming} onRename={(id, name) => change(id, { name })} onMove={reorder}
          onRemove={(id) => {
            const layer = scene.layers.find((item) => item.id === id)
            if (!layer || layer.locked) return false
            remove(layer)
            return true
          }}
          onMenu={(event, id) => {
            setSelectedId(id)
            layerMenu.open(event)
          }}
        />
      </Panel>

      <Mixer options={options} permissions={permissions} onAsk={(kind) => void allow(kind)} />

      <Panel area="properties" title="Properties" actions={<span className="scenes-panel-of">{(selected ?? scene).name}</span>}>
        {selected ? (
          <LayerProperties
            key={selected.id} layer={selected} home={homeRect(selected, layers.filter((layer) => layer !== selected), measureText)} options={options} permissions={permissions}
            linked={linked} cropping={cropping} onLinked={setLinked} onCropping={setCropping}
            onSource={(source, tag) => change(selected.id, { source }, tag ? `${tag} ${selected.id}` : null)}
            onText={(source, tag) => change(selected.id, changeText(selected, source, measureText), `${tag} ${selected.id}`)}
            onPlace={(rect, tag) => place(selected, rect, tag)}
            onCrop={(crop, tag) => change(selected.id, cropLayer(selected, crop), tag)}
            onShape={(shape) => change(selected.id, shapeLayer(selected, shape))}
            onEffects={(effects, tag) => change(selected.id, { effects }, tag)}
            onUnlock={() => change(selected.id, { locked: false })}
            onChooseImage={() => void chooseImage(selected)} onAllowCamera={() => void allow('camera')}
          />
        ) : (
          <SceneProperties scene={scene} onHotkey={(hotkey) => editor.change((all) => updateScene(all, scene.id, { hotkey }))} />
        )}
      </Panel>

      {layerMenu.menu}
      {sceneMenu.menu}
      {newScene.popover}
      {newLayer.popover}
      {shortcut && (
        <SceneShortcut
          scene={collection.scenes.find(({ id }) => id === shortcut.sceneId)} anchor={shortcut.anchor} onClose={() => setShortcut(null)}
          onChange={(hotkey) => editor.change((all) => updateScene(all, shortcut.sceneId, { hotkey }))}
        />
      )}
      {deleting && <DeleteScene scene={deleting} next={activeScene(removeScene(collection, deleting.id))} isLive={deleting.id === scene.id && !quick} onDelete={() => deleteScene(deleting.id)} onClose={() => setDeleting(null)} />}
    </div>
  )
}

function layerRow(layer: Layer, position: string, problem: string | null, change: (id: string, patch: Partial<Layer>) => void) {
  const { id, name, visible, locked, source } = layer
  const Icon = KIND_ICONS[source.kind]
  return {
    id, name, tip: problem ?? undefined, off: !visible,
    label: `${name}, ${KIND_LABELS[source.kind].toLowerCase()} layer, ${position}${problem ? `. ${problem}` : ''}`,
    icon: problem ? <Warning className="scenes-row-warn" weight="fill" /> : <Icon />,
    end: (tabIndex: number): ReactNode => (
      <>
        <IconButton
          tabIndex={tabIndex} data-set={locked || undefined} label={locked ? 'Unlock' : 'Lock in place'} aria-label={locked ? `Unlock ${name}` : `Lock ${name} in place`}
          icon={locked ? <LockSimple weight="fill" /> : <LockSimpleOpen />} onClick={() => change(id, { locked: !locked })}
        />
        <IconButton
          tabIndex={tabIndex} data-set={!visible || undefined} label={visible ? 'Hide' : 'Show'} aria-label={visible ? `Hide ${name}` : `Show ${name}`}
          icon={visible ? <Eye /> : <EyeSlash />} onClick={() => change(id, { visible: !visible })}
        />
      </>
    ),
  }
}

/** What to do next, in words. The handles are behind the live picture, but they work there too. */
function hint(selected: Layer | null, cropping: boolean, live: boolean): string {
  if (!selected) return 'Click a layer to move it, change its size or its look.'
  if (cropping) return 'Pull an edge inwards to cut it off, outwards to bring it back.'
  if (selected.locked) return 'Locked in place.'
  if (!selected.visible) return 'Hidden, so it is not in your clips.'
  if (coversStage(selected.rect)) return 'Fills the picture.'
  return live ? 'Drag it to move it, pull an edge to resize it.' : 'Pull a corner to resize it, with Shift to change its shape.'
}

/** Keys that work anywhere on the page. The handler is always the latest one, without subscribing again each time. */
function useKeys(handler: (event: KeyboardEvent) => void): void {
  const latest = useRef(handler)
  latest.current = handler
  useEffect(() => {
    const listen = (event: KeyboardEvent): void => latest.current(event)
    document.addEventListener('keydown', listen)
    return () => document.removeEventListener('keydown', listen)
  }, [])
}

function NoPicture({ engine, failed, onRestart }: { engine: EngineStatus; failed: boolean; onRestart: () => void }) {
  if (engine.isFake) return <p className="scenes-live">Test mode has no live picture. Your changes are still saved.</p>
  switch (engine.state) {
    case 'missing':
      return <p className="scenes-problem"><Warning weight="fill" />The recorder is not installed, so there is no live picture. You can still set up your scenes.</p>
    case 'crashed':
      return (
        <>
          <p className="scenes-problem"><Warning weight="fill" />The recorder stopped working. You can still set up your scenes.</p>
          <Button onClick={onRestart}>Start it again</Button>
        </>
      )
    case 'starting':
      return <p className="scenes-live">Starting the recorder. The live picture will appear in a moment.</p>
    case 'stopped':
      return <p className="scenes-live">The recorder is off, so there is no live picture. You can still set up your scenes.</p>
    case 'ready':
      return <p className="scenes-live">{failed ? 'The live picture could not be shown. Everything else still works.' : ''}</p>
  }
}

function SceneShortcut({ scene, anchor, onChange, onClose }: { scene: Scene | undefined; anchor: Anchor; onChange: (hotkey: string | null) => void; onClose: () => void }) {
  if (!scene) return null
  return (
    <Popover label={`Shortcut for ${scene.name}`} anchor={anchor} onClose={onClose}>
      <h2>Shortcut for {scene.name}</h2>
      <p>Press it anywhere, even in a game, to switch to this scene.</p>
      <div className="scenes-shortcut"><HotkeyField label={`Shortcut for ${scene.name}`} value={scene.hotkey} onChange={onChange} allowEmpty /></div>
    </Popover>
  )
}

function DeleteScene({ scene, next, isLive, onDelete, onClose }: { scene: Scene; next: Scene; isLive: boolean; onDelete: () => void; onClose: () => void }) {
  const count = scene.layers.length
  return (
    <Dialog
      title={`Delete ${scene.name}?`} onClose={onClose}
      actions={
        <>
          <Button onClick={onClose} data-autofocus="">Keep scene</Button>
          <Button tone="danger" onClick={onDelete}>Delete scene</Button>
        </>
      }
    >
      <p>{count === 1 ? 'Its layer is deleted with it.' : `Its ${count} layers are deleted with it.`}{isLive && ` Your clips will show ${next.name} instead.`}</p>
    </Dialog>
  )
}
