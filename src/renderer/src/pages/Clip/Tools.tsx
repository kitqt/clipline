// The side panel of the editor: one tool at a time.
import { useEffect, useRef, type ReactNode } from 'react'
import { ArrowCounterClockwise, Plus, SpeakerHigh, SpeakerX, Trash } from '@phosphor-icons/react'
import type { Aspect, Clip } from '@shared/types'
import { Button, Checkbox, IconButton, Slider } from '@/components/ui'
import { formatSize } from '@/lib/format'
import { lengthInWords, timeWithTenths } from '@/lib/words'
import { finishedMs, hasSeparateSound, shapesFor, type Draft } from './draft'
import { keptMs, type Piece } from './parts'
import { cropBox, ratioOf } from './shape'
import { MAX_TEXTS, NEW_WORDS, newText, TEXT_COLORS, TEXT_SIZE, type TextBox } from './text'

/** Changes with the same tag in a row are one step for undo. */
export type EditDraft = (patch: Partial<Draft>, tag?: string) => void

/* ---------- Cut ---------- */

export function CutTool({ pieces, active, onEdge, canSplit, longest, onGo, onTakeOut, onRestore }: {
  pieces: Piece[]
  active: number
  /** Trims to where the video stands */
  onEdge: (edge: 'start' | 'end') => void
  /** False when the clip can only be trimmed */
  canSplit: boolean
  /** Offered when the clip is over Discord's limit */
  longest: { limitBytes: number; apply: () => void } | null
  onGo: (ms: number) => void
  onTakeOut: (part: number) => void
  onRestore: (piece: Piece) => void
}) {
  const parts = pieces.filter(({ part }) => part !== null).length
  return (
    <>
      <h2>Trim {canSplit && 'and split'}</h2>
      <p>Drag the handles to trim.{canSplit && ' Split on both sides of a section to remove it.'}</p>
      <div className="edit-trim">
        <Button disabled={pieces[active]?.part == null && !pieces[active + 1]} onClick={() => onEdge('start')}>Set start <kbd>I</kbd></Button>
        <Button disabled={pieces[active]?.part == null && !pieces[active - 1]} onClick={() => onEdge('end')}>Set end <kbd>O</kbd></Button>
      </div>
      {longest && <Button onClick={longest.apply}>Keep only the end, up to {formatSize(longest.limitBytes)}</Button>}
      <ol className="clip-pieces">
        {pieces.map((piece, index) => {
          const { part, startMs, endMs } = piece
          const kept = part !== null
          return (
            <li key={index} data-out={!kept || undefined} data-active={index === active || undefined}>
              <button type="button" aria-current={index === active || undefined} onClick={() => onGo(startMs)}>
                <span>{kept ? `Part ${part + 1}` : 'Removed'}</span>
                <span>{timeWithTenths(startMs)} to {timeWithTenths(endMs)}</span>
              </button>
              {kept ? (
                <IconButton label={parts === 1 ? 'The last part has to stay' : 'Take this part out'} icon={<Trash />} disabled={parts === 1} onClick={() => onTakeOut(part)} />
              ) : canSplit || parts === 1 ? (
                <IconButton label="Bring it back" icon={<ArrowCounterClockwise />} onClick={() => onRestore(piece)} />
              ) : null}
            </li>
          )
        })}
      </ol>
    </>
  )
}

/* ---------- Speed ---------- */

const SPEEDS = [0.25, 0.5, 1, 2, 4]

export function SpeedTool({ draft, onEdit }: { draft: Draft; onEdit: EditDraft }) {
  const { speed, parts } = draft
  return (
    <>
      <div className="clip-presets" role="radiogroup" aria-label="Speed">
        {SPEEDS.map((value) => <Preset key={value} chosen={value === speed} onClick={() => onEdit({ speed: value })}>{value}×</Preset>)}
      </div>
      {/* Doubling and halving are equally far from normal. */}
      <Level label="Fine" value={`${speed}×`}>
        <Slider label="Speed" min={-2} max={2} step={0.1} value={Math.log2(speed)} onChange={(power) => onEdit({ speed: Math.round(2 ** power * 20) / 20 }, 'speed')} />
      </Level>
      <p>
        {speed === 1
          ? 'Slow a good moment down, or rush through a long one. Voices keep their pitch.'
          : `${lengthInWords(keptMs(parts), true)} become ${lengthInWords(finishedMs(draft), true)}. Voices keep their pitch.`}
      </p>
    </>
  )
}

const Preset = ({ chosen, onClick, children }: { chosen: boolean; onClick: () => void; children: ReactNode }) => (
  <button type="button" role="radio" aria-checked={chosen} onClick={onClick}>{children}</button>
)

const Level = ({ label, value, children }: { label: string; value: string; children: ReactNode }) => (
  <div className="clip-level"><span>{label}</span>{children}<output>{value}</output></div>
)

/* ---------- Sound ---------- */

export function SoundTool({ clip, draft, onEdit }: { clip: Clip; draft: Draft; onEdit: EditDraft }) {
  const { volumes } = draft
  if (!volumes.length) return <p>This clip has no sound.</p>
  const separate = hasSeparateSound(clip)
  const set = (track: number, volume: number, tag?: string): void => onEdit({ volumes: volumes.with(track, volume) }, tag && `${tag} ${track}`)
  const control = (track: number, label: string): ReactNode => {
    const volume = volumes[track]!
    return (
      <div className="clip-sound" key={track}>
        <h3>{label}</h3>
        <div className="clip-level">
          <IconButton label={volume ? `Turn ${label.toLowerCase()} off` : `Turn ${label.toLowerCase()} on`} icon={volume ? <SpeakerHigh /> : <SpeakerX />} onClick={() => set(track, volume ? 0 : 1)} />
          <Slider label={label} min={0} max={2} step={0.05} value={volume} onChange={(value) => set(track, value, 'volume')} />
          <output>{Math.round(volume * 100)}%</output>
        </div>
      </div>
    )
  }
  const loud = volumes.some((volume) => volume > 1)
  return (
    <>
      {separate ? [control(1, 'Computer sound'), control(2, 'Microphone')] : control(0, 'Volume')}
      <p>
        {separate
          ? 'Here you always hear both together. The finished clip has them at the volumes you set.'
          : loud ? 'Here it plays at 100% at most. The finished clip is louder.' : '100% leaves the sound as it is.'}
      </p>
      {clip.audioTracks === 1 && clip.kind !== 'import' && (
        <p>To change computer sound and microphone on their own in new clips, keep them apart in Settings, under Sound.</p>
      )}
    </>
  )
}

/* ---------- Shape ---------- */

const SHAPE_NAMES: Record<Aspect, [name: string, use: string]> = {
  '16:9': ['Wide', '16:9, screens'], '9:16': ['Tall', '9:16, phones'], '1:1': ['Square', '1:1'], '4:5': ['Portrait', '4:5, feeds'],
}

export function ShapeTool({ clip, draft, onEdit }: { clip: Clip; draft: Draft; onEdit: EditDraft }) {
  const { crop } = draft
  const card = (aspect: Aspect | null, ratio: number, name: string, use: string): ReactNode => (
    <button key={name} type="button" role="radio" aria-checked={(crop?.aspect ?? null) === aspect} onClick={() => onEdit({ crop: aspect && { aspect, x: crop?.x ?? 0.5, y: crop?.y ?? 0.5 } })}>
      <span className="clip-shape-box"><span style={{ aspectRatio: ratio, [ratio >= 1 ? 'width' : 'height']: '100%' }} /></span>
      <span>{name}<small>{use}</small></span>
    </button>
  )
  const { x, y, width, height } = cropBox(clip, crop)
  const centered = Math.abs(x + width / 2 - 0.5) < 0.001 && Math.abs(y + height / 2 - 0.5) < 0.001
  return (
    <>
      <div className="clip-shapes" role="radiogroup" aria-label="Shape">
        {card(null, clip.width / clip.height, 'Original', `${clip.width} × ${clip.height}`)}
        {shapesFor(clip).map((aspect) => card(aspect, ratioOf(aspect), ...SHAPE_NAMES[aspect]))}
      </div>
      {crop && (
        <>
          <p>Drag the frame on the picture to choose what stays.</p>
          <Button disabled={centered} onClick={() => onEdit({ crop: { ...crop, x: 0.5, y: 0.5 } })}>Move to the middle</Button>
        </>
      )}
    </>
  )
}

/* ---------- Text ---------- */

export function TextTool({ draft, selected, onSelect, onEdit }: { draft: Draft; selected: number | null; onSelect: (id: number | null) => void; onEdit: EditDraft }) {
  const { texts } = draft
  const text = texts.find(({ id }) => id === selected)
  const add = (): void => {
    const id = Math.max(0, ...texts.map((other) => other.id)) + 1
    // Each new one a little higher, so they do not cover each other.
    onEdit({ texts: [...texts, { ...newText(id), y: 0.85 - (texts.length % MAX_TEXTS) * 0.14 }] })
    onSelect(id)
  }
  const set = (patch: Partial<TextBox>, tag?: string): void => onEdit({ texts: texts.map((other) => (other.id === selected ? { ...other, ...patch } : other)) }, tag && `${tag} ${selected}`)
  return (
    <>
      {texts.length === 0 && <p>Put a few words on the picture. They stay for the whole clip.</p>}
      {texts.length > 0 && (
        <ul className="clip-text-list">
          {texts.map((other) => (
            <li key={other.id} data-active={other.id === selected || undefined}>
              <button type="button" aria-pressed={other.id === selected} onClick={() => onSelect(other.id)}>{other.words.trim() || 'Empty text'}</button>
              <IconButton label="Delete this text" icon={<Trash />} onClick={() => onEdit({ texts: texts.filter(({ id }) => id !== other.id) })} />
            </li>
          ))}
        </ul>
      )}
      {text && (
        <div className="clip-text-fields">
          <Words key={text.id} words={text.words} onChange={(words) => set({ words }, 'words')} />
          <Level label="Size" value={String(Math.round(text.size * 100))}>
            <Slider label="Size" min={TEXT_SIZE.min} max={TEXT_SIZE.max} step={0.01} value={text.size} onChange={(size) => set({ size }, 'size')} />
          </Level>
          <div className="clip-colors" role="radiogroup" aria-label="Colour">
            {TEXT_COLORS.map(({ value, label }) => (
              <button key={value} type="button" role="radio" aria-checked={value === text.color} aria-label={label} data-tip={label} style={{ background: value }} onClick={() => set({ color: value })} />
            ))}
          </div>
          <Checkbox label="Dark background" checked={text.plate} onChange={(plate) => set({ plate })} />
          <p>Drag it on the picture to move it.</p>
        </div>
      )}
      <Button icon={<Plus />} disabled={texts.length >= MAX_TEXTS} onClick={add}>{texts.length ? 'Add another text' : 'Add text'}</Button>
    </>
  )
}

/** Ready to type in: the words of a new text are replaced, those of another one are kept. */
function Words({ words, onChange }: { words: string; onChange: (words: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    ref.current?.focus()
    if (ref.current?.value === NEW_WORDS) ref.current.select()
  }, [])
  return <textarea ref={ref} className="input" rows={2} maxLength={200} aria-label="Words" value={words} onChange={(event) => onChange(event.target.value)} />
}
