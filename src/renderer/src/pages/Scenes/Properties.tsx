// Everything about the selected layer, or about the scene while no layer is selected.
import type { ReactNode } from 'react'
import {
  AlignBottom, AlignCenterHorizontal, AlignCenterVertical, AlignLeft, AlignRight, AlignTop, Crop as CropIcon, FolderOpen, LinkSimple, LinkSimpleBreak, LockSimple,
} from '@phosphor-icons/react'
import { CANVAS, PRIMARY_DISPLAY } from '@shared/constants'
import type { CaptureOptions, Layer, LayerEffects, LayerSource, Permissions, Rect, Scene } from '@shared/types'
import { HotkeyField } from '@/components/HotkeyField'
import { Button, IconButton, Note, Segmented, Slider, Switch } from '@/components/ui'
import { useApp } from '@/lib/store'
import { align, fillStage, fitStage, LEAST_LEFT, LEAST_SIZE, NO_CROP, setSize, setWidth, type Crop, type Edge } from './geometry'
import {
  changeEffects, effectGroups, GROUP_KEYS, isChanged, KIND_LABELS, MAX_FONT, MIN_FONT, shapeRatio, sourceProblem, windowLabel, type EffectGroup, type TextSource,
} from './model'
import { ColorField, Field, Group, NumberField, Picker, useKeyText, WideField } from './parts'

/* ---------- Scene ---------- */

const KEYS: [string, string[]][] = [
  ['Move the selected layer', ['Up', 'Down', 'Left', 'Right']],
  ['Move it further', ['Shift+Up']],
  ['Copy and paste a layer', ['CommandOrControl+C', 'CommandOrControl+V']],
  ['Duplicate', ['CommandOrControl+D']],
  ['Bring forward, send back', ['Alt+Up', 'Alt+Down']],
  ['Rename', ['F2']],
  ['Undo, redo', ['CommandOrControl+Z', 'CommandOrControl+Shift+Z']],
]
const SIGNS: Record<string, string> = { Left: '←', Right: '→' }

export function SceneProperties({ scene, onHotkey }: { scene: Scene; onHotkey: (hotkey: string | null) => void }) {
  const { settings, updateSettings } = useApp()
  const keys = useKeyText()
  return (
    <div className="scenes-properties">
      <p className="scenes-about">Choose a layer to change how it looks. These settings are for the whole scene.</p>
      <Group title="Scene" startsOpen>
        <WideField label="Shortcut to switch to it">
          <HotkeyField label={`Shortcut for ${scene.name}`} value={scene.hotkey} onChange={onHotkey} allowEmpty />
        </WideField>
        <WideField label="When you switch scenes">
          <Segmented
            label="When you switch scenes" value={settings.sceneTransition} options={[{ value: 'cut', label: 'Cut' }, { value: 'fade', label: 'Fade' }]}
            onChange={(sceneTransition) => void updateSettings({ sceneTransition })}
          />
        </WideField>
      </Group>
      <Group title="Mouse and keys" startsOpen>
        <dl className="scenes-keys">
          {KEYS.map(([what, list]) => (
            <div key={what}>
              <dt>{what}</dt>
              <dd>{list.map((key) => SIGNS[key] ?? keys(key)).join('  ')}</dd>
            </div>
          ))}
          <div><dt>Change the shape freely</dt><dd>Shift and pull</dd></div>
          <div><dt>Move without snapping</dt><dd>{keys('Alt')} and drag</dd></div>
        </dl>
      </Group>
    </div>
  )
}

/* ---------- Layer ---------- */

export interface LayerPropertiesProps {
  layer: Layer
  /** Where "reset" puts it */
  home: Rect
  options: CaptureOptions | null
  permissions: Permissions | null
  linked: boolean
  cropping: boolean
  onLinked: (linked: boolean) => void
  onCropping: (cropping: boolean) => void
  onSource: (source: LayerSource, tag?: string) => void
  onText: (source: TextSource, tag: string) => void
  /** tag groups quick changes into one undo step */
  onPlace: (rect: Rect, tag: string | null) => void
  onCrop: (crop: Crop, tag: string | null) => void
  onShape: (shape: LayerEffects['shape']) => void
  onEffects: (effects: LayerEffects | undefined, tag: string | null) => void
  onUnlock: () => void
  onChooseImage: () => void
  onAllowCamera: () => void
}

export function LayerProperties(props: LayerPropertiesProps) {
  const { layer, options, permissions, onEffects, onCrop, onAllowCamera } = props
  const windows = useApp().info.platform === 'win32'
  const { source, effects } = layer
  const problem = sourceProblem(source, options)
  const cameraBlocked = source.kind === 'webcam' && permissions && (permissions.camera === 'denied' || permissions.camera === 'not_asked')
  const reset = (group: EffectGroup): (() => void) | null =>
    !isChanged(effects, group) ? null
      : group === 'crop' ? () => onCrop(NO_CROP, null)
        : () => onEffects(changeEffects(effects, Object.fromEntries(GROUP_KEYS[group].map((key) => [key, undefined]))), null)
  const groups: Record<EffectGroup, () => ReactNode> = {
    crop: () => <Group key="crop" title="Crop" onReset={reset('crop')}><CropFields {...props} /></Group>,
    look: () => <Group key="look" title="Look" startsOpen onReset={reset('look')}><LookFields {...props} /></Group>,
    removeColor: () => <Group key="key" title="Green screen" onReset={reset('removeColor')}><KeyFields {...props} /></Group>,
    colors: () => <Group key="colors" title="Colours" onReset={reset('colors')}><ColorFields {...props} /></Group>,
  }
  return (
    <div className="scenes-properties">
      {cameraBlocked ? (
        <Note tone="warn">
          {windows ? 'Windows is blocking the camera, so the layer is blank. Turn on camera access for desktop apps.' : 'Your camera is off for this app, so the layer is blank.'}
          <Button onClick={onAllowCamera}>{windows ? 'Open settings' : 'Allow camera'}</Button>
        </Note>
      ) : (
        problem && <Note tone="warn">{problem}</Note>
      )}
      <Group title={KIND_LABELS[source.kind]} startsOpen><SourceFields {...props} /></Group>
      <PlaceGroup {...props} />
      {effectGroups(source).map((group) => groups[group]())}
    </div>
  )
}

const EDGES: { edge: Edge; label: string; Icon: typeof AlignLeft }[] = [
  { edge: 'left', label: 'Move to the left edge', Icon: AlignLeft },
  { edge: 'centre', label: 'Centre from left to right', Icon: AlignCenterHorizontal },
  { edge: 'right', label: 'Move to the right edge', Icon: AlignRight },
  { edge: 'top', label: 'Move to the top edge', Icon: AlignTop },
  { edge: 'middle', label: 'Centre from top to bottom', Icon: AlignCenterVertical },
  { edge: 'bottom', label: 'Move to the bottom edge', Icon: AlignBottom },
]

function PlaceGroup({ layer, home, options, linked, onLinked, onPlace, onUnlock }: LayerPropertiesProps) {
  const { rect, locked, source, id } = layer
  const share = Math.round((rect.width / CANVAS.width) * 100)
  const isMoved = !locked && (['x', 'y', 'width', 'height'] as const).some((key) => home[key] !== rect[key])
  // Letters keep their proportions whatever happens; a plain area has none.
  const canLink = source.kind !== 'text' && source.kind !== 'color'
  const keep = source.kind === 'text' || (canLink && linked)
  const ratio = shapeRatio(layer, options)
  const number = (key: 'x' | 'y', sign: string, label: string): ReactNode => (
    <NumberField label={label} sign={sign} value={rect[key]} min={-9999} max={9999} disabled={locked} onChange={(value) => onPlace({ ...rect, [key]: value }, `place ${id}`)} />
  )
  const size = (key: 'width' | 'height', sign: string, label: string): ReactNode => (
    <NumberField label={label} sign={sign} value={rect[key]} min={LEAST_SIZE} max={9999} disabled={locked} onChange={(value) => onPlace(setSize(rect, { [key]: value }, keep), `place ${id}`)} />
  )
  return (
    <Group title="Position and size" startsOpen onReset={isMoved ? () => onPlace(home, null) : null}>
      {locked && (
        <div className="scenes-locked">
          <LockSimple weight="fill" />
          <span>Locked in place</span>
          <Button onClick={onUnlock}>Unlock</Button>
        </div>
      )}
      <div className="scenes-numbers">
        {number('x', 'X', 'Distance from the left')}
        {number('y', 'Y', 'Distance from the top')}
        <span />
        {size('width', 'W', 'Width')}
        {size('height', 'H', 'Height')}
        {canLink && (
          <IconButton
            label={linked ? 'Width and height change together' : 'Width and height change on their own'} aria-pressed={linked} disabled={locked}
            icon={linked ? <LinkSimple /> : <LinkSimpleBreak />} onClick={() => onLinked(!linked)}
          />
        )}
      </div>
      {source.kind !== 'text' && (
        <Field label="Size" value={`${share}%`}>
          <Slider label="Size" min={5} max={Math.max(100, share)} value={share} disabled={locked} onChange={(value) => onPlace(setWidth(rect, (value / 100) * CANVAS.width), `size ${id}`)} />
        </Field>
      )}
      <div className="scenes-align" role="group" aria-label="Move to an edge or the middle">
        {EDGES.map(({ edge, label, Icon }) => <IconButton key={edge} label={label} icon={<Icon />} disabled={locked} onClick={() => onPlace(align(rect, edge), null)} />)}
      </div>
      <div className="scenes-buttons">
        <Button disabled={locked} data-tip="As large as possible, with all of it in the picture" onClick={() => onPlace(fitStage(ratio), null)}>Fit</Button>
        <Button disabled={locked || source.kind === 'text'} data-tip="Large enough to leave no empty edges" onClick={() => onPlace(fillStage(ratio), null)}>Fill</Button>
        <Button disabled={locked} data-tip="In the middle, at the same size" onClick={() => onPlace(align(align(rect, 'centre'), 'middle'), null)}>Centre</Button>
      </div>
    </Group>
  )
}

const asPercent = (share: number): number => Math.round(share * 100)

function CropFields({ layer, cropping, onCropping, onCrop }: LayerPropertiesProps) {
  const crop = layer.effects?.crop ?? NO_CROP
  const side = (key: keyof Crop, opposite: keyof Crop, sign: string, label: string): ReactNode => (
    <NumberField
      label={label} sign={sign} unit="%" value={asPercent(crop[key])} min={0} max={Math.floor(100 * (1 - LEAST_LEFT - crop[opposite]))}
      onChange={(value) => onCrop({ ...crop, [key]: value / 100 }, `crop ${layer.id}`)}
    />
  )
  return (
    <>
      <div className="scenes-numbers" data-pairs="">
        {side('left', 'right', 'Left', 'Cut off at the left')}
        {side('right', 'left', 'Right', 'Cut off at the right')}
        {side('top', 'bottom', 'Top', 'Cut off at the top')}
        {side('bottom', 'top', 'Bottom', 'Cut off at the bottom')}
      </div>
      <Button icon={<CropIcon />} aria-pressed={cropping} disabled={layer.locked || !layer.visible} onClick={() => onCropping(!cropping)}>
        {cropping ? 'Done cropping' : 'Crop on the stage'}
      </Button>
    </>
  )
}

function LookFields({ layer, onShape, onEffects }: LayerPropertiesProps) {
  const { effects, source, id } = layer
  const opacity = effects?.opacity ?? 1
  const mirrorLabel = source.kind === 'webcam' ? 'Mirror, like a selfie' : 'Mirror'
  return (
    <>
      {source.kind !== 'text' && (
        <WideField>
          <Segmented
            label="Shape" value={effects?.shape ?? 'plain'} options={[{ value: 'plain', label: 'Plain' }, { value: 'rounded', label: 'Rounded' }, { value: 'circle', label: 'Circle' }]}
            onChange={(shape) => onShape(shape === 'plain' ? undefined : shape)}
          />
        </WideField>
      )}
      <Field label="Opacity" value={`${asPercent(opacity)}%`}>
        <Slider label="Opacity" min={0} max={100} value={asPercent(opacity)} onChange={(value) => onEffects(changeEffects(effects, { opacity: value / 100 }), `opacity ${id}`)} />
      </Field>
      {source.kind !== 'color' && (
        <div className="scenes-switch">
          <span>{mirrorLabel}</span>
          <Switch label={mirrorLabel} checked={effects?.mirror ?? false} onChange={(mirror) => onEffects(changeEffects(effects, { mirror }), null)} />
        </div>
      )}
    </>
  )
}

/** The colours that such screens and walls are sold in */
const SCREENS = [{ value: '#00B140', label: 'Green' }, { value: '#0047BB', label: 'Blue' }]

function KeyFields({ layer, onEffects }: LayerPropertiesProps) {
  const { effects, id } = layer
  const key = effects?.removeColor
  const change = (removeColor: LayerEffects['removeColor'], tag: string | null = null): void => onEffects(changeEffects(effects, { removeColor }), tag)
  return (
    <>
      <div className="scenes-switch">
        <span>Make one colour see-through</span>
        <Switch label="Make one colour see-through" checked={!!key} onChange={(on) => change(on ? { color: SCREENS[0]!.value, strength: 0.4 } : undefined)} />
      </div>
      {key && (
        <>
          <WideField>
            <Segmented label="Colour of the screen behind you" value={key.color.toUpperCase()} options={SCREENS} onChange={(color) => change({ ...key, color })} />
          </WideField>
          <Field label="Colour"><ColorField label="Colour to remove" value={key.color} onChange={(color) => change({ ...key, color }, `key ${id}`)} /></Field>
          <Field label="Strength" value={`${asPercent(key.strength)}%`}>
            <Slider label="Strength" min={0} max={100} value={asPercent(key.strength)} onChange={(value) => change({ ...key, strength: value / 100 }, `strength ${id}`)} />
          </Field>
          <p className="scenes-hint">Raise it until the wall is gone, but stop before you fade.</p>
        </>
      )}
    </>
  )
}

function ColorFields({ layer: { effects, id }, onEffects }: LayerPropertiesProps) {
  return (['brightness', 'contrast', 'saturation'] as const).map((key) => {
    const label = { brightness: 'Brightness', contrast: 'Contrast', saturation: 'Saturation' }[key]
    const value = asPercent(effects?.[key] ?? 0)
    return (
      <Field key={key} label={label} value={value > 0 ? `+${value}` : String(value).replace('-', '−')}>
        <Slider label={label} min={-100} max={100} value={value} onChange={(next) => onEffects(changeEffects(effects, { [key]: next / 100 }), `${key} ${id}`)} />
      </Field>
    )
  })
}

function SourceFields({ layer, options, onSource, onText, onChooseImage }: LayerPropertiesProps) {
  const { source } = layer
  const missing = options ? undefined : 'Listed once the recorder runs'
  const windows = options?.windows.map((window) => ({ id: window.id, label: windowLabel(window) })) ?? []
  const picker = (label: string, value: string, choices: { id: string; label: string }[], onChange: (id: string) => void): ReactNode => (
    <WideField><Picker label={label} missing={missing} value={value} choices={choices} onChange={onChange} /></WideField>
  )
  switch (source.kind) {
    case 'display': {
      const main = options?.displays.find((display) => display.primary)
      return picker('Which display', source.displayId, [
        { id: PRIMARY_DISPLAY, label: main ? `Main display (${main.name})` : 'Main display' },
        ...(options?.displays ?? []).map((display) => ({ id: display.id, label: display.name })),
      ], (displayId) => onSource({ kind: 'display', displayId }))
    }
    case 'window': return picker('Which window', source.windowId, windows, (windowId) => onSource({ kind: 'window', windowId }))
    case 'game':
      return picker('Which game', source.windowId ?? '', [{ id: '', label: 'Any full-screen game' }, ...windows], (windowId) => onSource({ kind: 'game', windowId: windowId || null }))
    case 'webcam':
      return picker('Which camera', source.deviceId, options?.cameras.map((camera) => ({ id: camera.id, label: camera.name })) ?? [], (deviceId) => onSource({ kind: 'webcam', deviceId }))
    case 'image':
      return (
        <div className="scenes-file">
          <span data-tip={source.path}>{source.path.split(/[\\/]/).at(-1)}</span>
          <Button icon={<FolderOpen />} onClick={onChooseImage}>Replace</Button>
        </div>
      )
    case 'color':
      return <Field label="Colour"><ColorField label="Colour" value={source.color} onChange={(color) => onSource({ ...source, color }, 'colour')} /></Field>
    case 'text':
      return (
        <>
          <WideField>
            <textarea className="input" aria-label="Words" rows={2} maxLength={500} value={source.text} onChange={(event) => onText({ ...source, text: event.target.value }, 'words')} />
          </WideField>
          <Field label="Size" value={String(source.fontSize)}>
            <Slider label="Text size" min={MIN_FONT} max={MAX_FONT} value={source.fontSize} onChange={(fontSize) => onText({ ...source, fontSize }, 'font')} />
          </Field>
          <Field label="Colour"><ColorField label="Colour" value={source.color} onChange={(color) => onText({ ...source, color }, 'colour')} /></Field>
        </>
      )
  }
}
