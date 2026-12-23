import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowCounterClockwise, ArrowLeft, ArrowUUpLeft, ArrowUUpRight, ArrowsHorizontal, Crop as CropIcon, Gauge, MagnifyingGlassMinus, MagnifyingGlassPlus, Scissors,
  SpeakerHigh, SplitHorizontal, TextT, Trash, type Icon,
} from '@phosphor-icons/react'
import { canEditPicture } from '@shared/clips'
import { DISCORD_LIMIT_BYTES } from '@shared/constants'
import { openServers } from '@shared/discord'
import type { Clip, ExportOptions } from '@shared/types'
import { Button, Dialog, IconButton, Note } from '@/components/ui'
import { useClipActions } from '@/components/useClipActions'
import { call } from '@/lib/api'
import { useApp } from '@/lib/store'
import { timeWithTenths } from '@/lib/words'
import type { ViewProps } from './ClipPage'
import { buildEdit, exportOptions, finishedMs, heardVolume, isSame, newDraft, type Draft, type SaveChoices } from './draft'
import { EditStage } from './EditStage'
import { longestThatFits, trimLimit } from './fit'
import { useFrames } from './frames'
import { begin, change, redo, settle, undo } from './history'
import { useKeys, useLast } from './hooks'
import { KeyHelp } from './KeyHelp'
import { joined, moveEdge, pieceAt, piecesOf, playableFrom, playedAt, removePart, restore, splitAt, type Edge, type Part, type Piece } from './parts'
import { Transport, Volume } from './PlayerControls'
import { SavePanel } from './SavePanel'
import { outputSize } from './shape'
import { Unplayable } from './states'
import { renderOverlay } from './text'
import { Timeline } from './Timeline'
import { CutTool, ShapeTool, SoundTool, SpeedTool, TextTool, type EditDraft } from './Tools'
import { usePlayer, useVideoTime, type Player } from './usePlayer'
import { zoomBy, type View } from './view'
import { useWave } from './wave'

type Tool = 'cut' | 'speed' | 'sound' | 'shape' | 'text'
const TOOLS: { id: Tool; label: string; Icon: Icon }[] = [
  { id: 'cut', label: 'Cut', Icon: Scissors }, { id: 'speed', label: 'Speed', Icon: Gauge }, { id: 'sound', label: 'Sound', Icon: SpeakerHigh },
  { id: 'shape', label: 'Crop', Icon: CropIcon }, { id: 'text', label: 'Text', Icon: TextT },
]

/** Edits that were left without an answer, for example by going to another page. They are there again when the editor opens. */
const drafts = new Map<string, Draft>()

export function EditView({ clip, startMs, place }: ViewProps) {
  const { openClip, toast, attempt, settings, discord } = useApp()
  const actions = useClipActions()
  const fresh = useMemo(() => newDraft(clip), [clip.id])
  const [history, setHistory] = useState(() => (drafts.has(clip.id) ? change(begin(fresh), drafts.get(clip.id)!) : begin(fresh)))
  const draft = history.present
  const [tool, setTool] = useState<Tool>('cut')
  const [textId, setTextId] = useState<number | null>(null)
  const [view, setView] = useState<View>({ startMs: 0, endMs: clip.durationMs })
  const limit = trimLimit(clip.sizeBytes, clip.upload.state === 'too_big', DISCORD_LIMIT_BYTES[settings.discordLimit])
  const tooBig = clip.sizeBytes > limit
  const onlyTrim = !canEditPicture(clip)
  const [choices, setChoices] = useState<SaveChoices>({ format: 'mp4', size: tooBig && !onlyTrim ? 'discord' : 'original', maxHeight: null, fps: null })
  const [jobId, setJobId] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)

  const player = usePlayer({ durationMs: clip.durationMs, fps: clip.fps || 60, startMs, gain: heardVolume(clip, draft.volumes) })
  const { play, pause } = usePartsPlayback(player, draft.parts)
  const toggle = player.playing ? pause : play
  const frames = useFrames(clip, !player.failed)
  const peaks = useWave(clip)
  const { setRate } = player
  useEffect(() => setRate(draft.speed), [setRate, draft.speed])

  /* Changes */
  const edit: EditDraft = (patch, tag) => setHistory((now) => change(now, { ...now.present, ...patch }, tag))
  const onSettle = (): void => setHistory(settle)
  const setParts = (parts: Part[]): void => void (parts !== draft.parts && edit({ parts }))
  const pieces = useMemo(() => piecesOf(draft.parts, clip.durationMs), [draft.parts, clip.durationMs])
  // The playhead can be a hair before the moment it was sent to.
  const active = useVideoTime(player.ref, (ms) => pieceAt(pieces, ms + 1))
  const piece = pieces[Math.min(active, pieces.length - 1)]!
  const onEdge = (part: number, edge: Edge, toMs: number): void => {
    const parts = moveEdge(draft.parts, part, edge, toMs, clip.durationMs)
    edit({ parts }, `edge ${part} ${edge}`)
    player.pause()
    player.seek(edge === 'start' ? parts[part]!.startMs : parts[part]!.endMs)
  }
  const split = (): void => setParts(splitAt(draft.parts, player.at()))
  const takeOut = (part: number): void => setParts(removePart(draft.parts, part))
  const bringBack = (gap: Piece): void => setParts(onlyTrim ? [{ startMs: Math.min(gap.startMs, draft.parts[0]!.startMs), endMs: Math.max(gap.endMs, draft.parts[0]!.endMs) }] : restore(draft.parts, gap))
  /** In a gap, the neighbour is what people mean: the next part starts here, or the one before ends here. */
  const edgeHere = (edge: Edge): void => {
    const near = piece.part ?? pieces[active + (edge === 'start' ? 1 : -1)]?.part
    if (near == null) return
    setParts(moveEdge(draft.parts, near, edge, player.at(), clip.durationMs))
  }
  const takeOutOrBack = (): void => (piece.part === null ? bringBack(piece) : takeOut(piece.part))
  const canTakeOut = piece.part === null || draft.parts.length > 1
  const zoom = (factor: number): void => setView((now) => zoomBy(now, factor, player.at(), clip.durationMs))
  const selectText = (id: number | null): void => {
    setTextId(id)
    if (id !== null) setTool('text')
  }

  /* Leaving */
  const saved = useRef(fresh)
  const discarded = useRef(false)
  const dirty = !isSame(draft, saved.current)
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => void (here.current = false)
  }, [])
  useEffect(() => void (place.current = player.at), [place, player.at])
  useLast(() => {
    if (dirty && !discarded.current) drafts.set(clip.id, draft)
    else drafts.delete(clip.id)
  })
  const leave = (): void => {
    discarded.current = !jobId
    openClip(clip.id)
  }
  const askToLeave = (): void => (dirty && !jobId ? setAsking(true) : leave())
  const isBack = useRef(drafts.has(clip.id))
  useEffect(() => {
    if (isBack.current) toast({ tone: 'info', message: 'Your last edit of this clip is still here. Choose Start over to begin again.' })
    isBack.current = false
  }, [toast])

  /* Saving */
  const save = async (to: ExportOptions['to']): Promise<void> => {
    const id = crypto.randomUUID()
    const options = exportOptions(choices, to, limit)
    player.pause()
    setJobId(id)
    const made = await attempt(async () => {
      const overlay = options.format === 'mp3' ? null : await renderOverlay(draft.texts, outputSize(clip, draft.crop, options.maxHeight))
      return call('edit:export', id, clip.id, buildEdit(draft, overlay), options)
    })
    setJobId(null)
    if (made == null) return
    saved.current = draft
    drafts.delete(clip.id)
    if (typeof made === 'string') return toast({ tone: 'success', message: `Saved as ${made.split(/[\\/]/).at(-1)}.` })
    // With several servers, the choice stands next to the new clip.
    const canUpload = openServers(discord).length === 1 && made.sizeBytes <= limit
    if (here.current) openClip(made.id)
    toast({
      tone: 'success', message: 'Saved as a new clip.', clipId: made.id,
      ...(here.current && canUpload && { action: { label: 'Upload to Discord', do: { upload: made.id } } }),
    })
  }
  const cancel = (): void => void (jobId && attempt(() => call('edit:cancel', jobId)))

  const busy = jobId !== null
  useKeys({
    Escape: askToLeave,
    ...(!busy && {
      ' ': toggle, k: toggle,
      j: () => player.seekBy(-10_000), l: () => player.seekBy(10_000),
      ArrowLeft: () => player.seekBy(-5000), ArrowRight: () => player.seekBy(5000),
      Home: () => player.seek(draft.parts[0]!.startMs), End: () => player.seek(draft.parts.at(-1)!.endMs),
      ',': () => player.step(-1), '.': () => player.step(1),
      m: player.toggleMute,
      i: () => edgeHere('start'), o: () => edgeHere('end'),
      s: !onlyTrim && split,
      Delete: !onlyTrim && canTakeOut && takeOutOrBack, Backspace: !onlyTrim && canTakeOut && takeOutOrBack,
      '+': () => zoom(1.6), '=': () => zoom(1.6), '-': () => zoom(1 / 1.6),
      'mod+z': () => setHistory(undo), 'mod+shift+z': () => setHistory(redo), 'mod+y': () => setHistory(redo),
    }),
  })

  const nothing = isSame(draft, fresh) && choices.format === 'mp4' && choices.size === 'original' && !choices.maxHeight && !choices.fps
  return (
    <>
      <header className="clip-bar" data-keep>
        <Button tone="quiet" icon={<ArrowLeft />} onClick={askToLeave}>Back to clip</Button>
        <span className="clip-bar-line" />
        <h1>{clip.title}</h1>
        <IconButton label="Undo" icon={<ArrowUUpLeft />} disabled={busy || !history.past.length} onClick={() => setHistory(undo)} />
        <IconButton label="Redo" icon={<ArrowUUpRight />} disabled={busy || !history.future.length} onClick={() => setHistory(redo)} />
        <Button tone="quiet" icon={<ArrowCounterClockwise />} disabled={busy || isSame(draft, fresh)} onClick={() => edit(fresh)}>Start over</Button>
        <KeyHelp mode="edit" />
      </header>
      <div className="clip-body">
        <section className="clip-viewer" aria-label="Preview" inert={busy}>
          <EditStage
            clip={clip} player={player} draft={draft} choosingShape={tool === 'shape' && !onlyTrim} selectedText={tool === 'text' ? textId : null} onToggle={toggle}
            onCrop={(crop) => edit({ crop }, 'crop')} onText={(text) => edit({ texts: draft.texts.map((other) => (other.id === text.id ? text : other)) }, `place ${text.id}`)}
            onSelectText={selectText} onRemoveText={(id) => edit({ texts: draft.texts.filter((text) => text.id !== id) })} onSettle={onSettle}
          >
            {player.failed && <Unplayable clip={clip} actions={actions} onRetry={player.reload} />}
          </EditStage>
          <div className="clip-controls">
            <div className="clip-buttons">
              <Transport player={player} onToggle={toggle} />
              <PlayedTime player={player} draft={draft} />
              {!onlyTrim && (
                <>
                  <Button icon={<SplitHorizontal />} aria-label="Split" data-tip="Split at the playhead (S)" onClick={split}><span>Split</span></Button>
                  <Button
                    icon={piece.part === null ? <ArrowCounterClockwise /> : <Trash />} disabled={!canTakeOut} aria-label={piece.part === null ? 'Bring back' : 'Delete part'}
                    data-tip={piece.part === null ? 'Bring back what was taken out here' : 'Take out the part under the playhead (Delete)'} onClick={takeOutOrBack}
                  >
                    <span>{piece.part === null ? 'Bring back' : 'Delete part'}</span>
                  </Button>
                </>
              )}
              <span className="clip-bar-space" />
              {clip.audioTracks > 0 && <Volume player={player} />}
              <IconButton label="Zoom out" icon={<MagnifyingGlassMinus />} disabled={view.endMs - view.startMs >= clip.durationMs} onClick={() => zoom(1 / 1.6)} />
              <IconButton label="Zoom in" icon={<MagnifyingGlassPlus />} onClick={() => zoom(1.6)} />
              <IconButton label="Show the whole clip" icon={<ArrowsHorizontal />} disabled={view.endMs - view.startMs >= clip.durationMs} onClick={() => setView({ startMs: 0, endMs: clip.durationMs })} />
            </div>
            <Timeline
              clip={clip} player={player} pieces={pieces} active={active} frames={frames} peaks={peaks} gain={heardVolume(clip, draft.volumes)}
              view={view} onView={setView} onEdge={onEdge} onSettle={onSettle}
            />
          </div>
        </section>
        <aside className="clip-side" aria-label="Tools">
          {onlyTrim ? (
            <OnlyTrim clip={clip} />
          ) : (
            <div className="clip-tabs" role="tablist" aria-label="Tools">
              {TOOLS.map(({ id, label, Icon: Sign }) => (
                <button key={id} type="button" role="tab" id={`clip-tab-${id}`} aria-selected={tool === id} aria-controls="clip-tool" onClick={() => setTool(id)}>
                  <Sign size={18} />{label}
                </button>
              ))}
            </div>
          )}
          <div className="clip-tool" id="clip-tool" role="tabpanel" aria-labelledby={onlyTrim ? undefined : `clip-tab-${tool}`} inert={busy} onPointerUp={onSettle} onKeyUp={onSettle}>
            {tool === 'cut' && (
              <CutTool
                pieces={pieces} active={active} onEdge={edgeHere} canSplit={!onlyTrim} onGo={player.seek} onTakeOut={takeOut} onRestore={bringBack}
                longest={tooBig ? { limitBytes: limit, apply: () => {
                  const part = longestThatFits(clip, limit)
                  edit({ parts: [part] })
                  player.pause()
                  player.seek(part.startMs)
                } } : null}
              />
            )}
            {tool === 'speed' && <SpeedTool draft={draft} onEdit={edit} />}
            {tool === 'sound' && <SoundTool clip={clip} draft={draft} onEdit={edit} />}
            {tool === 'shape' && <ShapeTool clip={clip} draft={draft} onEdit={edit} />}
            {tool === 'text' && <TextTool draft={draft} selected={textId} onSelect={selectText} onEdit={edit} />}
          </div>
          <SavePanel
            clip={clip} draft={draft} limit={limit} choices={choices} onChoices={setChoices} onlyTrim={onlyTrim} untouched={nothing} jobId={jobId} onSave={(to) => void save(to)} onCancel={cancel}
          />
        </aside>
      </div>
      {asking && (
        <Dialog
          title="Leave without saving?" onClose={() => setAsking(false)}
          actions={<><Button data-autofocus="" onClick={() => setAsking(false)}>Keep editing</Button><Button tone="danger" onClick={leave}>Leave</Button></>}
        >
          <p>Your changes are lost. The original clip stays as it is.</p>
        </Dialog>
      )}
    </>
  )
}

function OnlyTrim({ clip }: { clip: Clip }) {
  const { go } = useApp()
  return (
    <div className="clip-part">
      <Note>
        This clip is saved as {clip.codec.toUpperCase()}, so here you can only move its ends. For cuts, speed, text and the rest, save new clips as H.264.
        <Button onClick={() => go('settings', 'quality')}>Open quality settings</Button>
      </Note>
    </div>
  )
}

/** Time in the finished clip, not in the original. */
function PlayedTime({ player, draft }: { player: Player; draft: Draft }) {
  const { parts, speed } = draft
  const tenths = useVideoTime(player.ref, (ms) => Math.floor(playedAt(parts, ms) / speed / 100))
  return <span className="clip-time">{timeWithTenths(tenths * 100)} <span>/ {timeWithTenths(finishedMs(draft))}</span></span>
}

/** Plays only what is kept, one part after the other. */
function usePartsPlayback(player: Player, parts: Part[]): { play: () => void; pause: () => void } {
  const { ref, playing, play: start, pause, seek, at } = player
  const latest = useRef<Part[]>([])
  latest.current = useMemo(() => joined(parts), [parts])
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const check = (): void => {
      const video = ref.current
      if (video && !video.seeking) {
        const now = video.currentTime * 1000
        const next = playableFrom(latest.current, now)
        if (next === null) {
          video.pause()
          seek(latest.current.at(-1)!.endMs)
        } else if (next > now + 1) seek(next)
      }
      frame = requestAnimationFrame(check)
    }
    check()
    return () => cancelAnimationFrame(frame)
  }, [playing, ref, seek])
  const play = (): void => {
    const from = playableFrom(latest.current, at())
    if (from === null) seek(latest.current[0]!.startMs)
    else if (from > at()) seek(from)
    start()
  }
  return { play, pause }
}
