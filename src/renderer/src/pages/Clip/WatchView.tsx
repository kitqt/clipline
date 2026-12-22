import { useEffect, useRef, type ReactNode } from 'react'
import { ArrowLeft, CaretLeft, CaretRight, Copy, DotsThree, FolderOpen, Scissors, Star, Trash } from '@phosphor-icons/react'
import { useMenu } from '@/components/Menu'
import { Button, IconButton } from '@/components/ui'
import { useClipActions } from '@/components/useClipActions'
import { call, mediaUrl } from '@/lib/api'
import { useApp } from '@/lib/store'
import type { ViewProps } from './ClipPage'
import { Details } from './Details'
import { useKeys } from './hooks'
import { KeyHelp } from './KeyHelp'
import { addMoment } from './moments'
import { Picture } from './Picture'
import { PlayerControls } from './PlayerControls'
import { Missing, Unplayable } from './states'
import { useFullScreen } from './useFullScreen'
import { usePlayer } from './usePlayer'

export function WatchView({ clip, previousId, nextId, onBack, startMs, place }: ViewProps) {
  const { openClip, deleting, attempt, toast } = useApp()
  const actions = useClipActions()
  const picture = clip.kind === 'screenshot'
  const player = usePlayer({ durationMs: clip.durationMs, fps: clip.fps || 60, startMs })
  const viewer = useRef<HTMLElement>(null)
  const { full, idle, toggle: toggleFull } = useFullScreen(viewer)
  const playable = !picture && !clip.fileMissing && !player.failed
  const editable = playable && clip.durationMs > 0
  useEffect(() => void (place.current = player.at), [place, player.at])

  const { pause } = player
  const asking = deleting !== null
  useEffect(() => {
    if (asking) pause()
  }, [asking, pause])

  const open = (id: string | null) => id !== null && (() => openClip(id))
  const remove = (): void => {
    const next = nextId ?? previousId
    actions.remove([clip], next ? () => openClip(next) : onBack)
  }
  const more = useMenu('More for this clip', () => actions.menuFor([clip], { open: true, onDeleted: onBack }), 'end')
  const mark = (ms: number): void => {
    const markers = addMoment(clip.markers, ms)
    if (markers !== clip.markers) void attempt(() => call('library:setMarkers', clip.id, markers))
  }
  const saveFrame = (): void => void attempt(async () => {
    const made = await call('library:saveFrame', clip.id, player.at())
    toast({ tone: 'success', message: 'This frame is saved as a picture.', clipId: made.id })
  })
  const copyFrame = (): void => void attempt(async () => {
    await call('library:copyFrame', clip.id, player.at())
    toast({ tone: 'success', message: 'Picture copied. Paste it into a chat or a document.' })
  })

  useKeys({
    Escape: () => !document.fullscreenElement && onBack(),
    n: open(nextId),
    p: open(previousId),
    e: editable && (() => actions.edit(clip)),
    Delete: remove,
    ...(playable && {
      ' ': player.toggle, k: player.toggle,
      j: () => player.seekBy(-10_000), l: () => player.seekBy(10_000),
      ArrowLeft: () => player.seekBy(-5000), ArrowRight: () => player.seekBy(5000),
      ArrowUp: () => player.setVolume(Math.min(1, player.volume + 0.05)), ArrowDown: () => player.setVolume(Math.max(0, player.volume - 0.05)),
      Home: () => player.seek(0), End: () => player.seek(clip.durationMs),
      ',': () => player.step(-1), '.': () => player.step(1),
      m: player.toggleMute, f: toggleFull,
    }),
  })

  return (
    <>
      <header className="clip-bar">
        <Button tone="quiet" icon={<ArrowLeft />} onClick={onBack}>Library</Button>
        <span className="clip-bar-line" />
        <IconButton label="Previous clip" icon={<CaretLeft />} disabled={!previousId} onClick={() => openClip(previousId)} />
        <IconButton label="Next clip" icon={<CaretRight />} disabled={!nextId} onClick={() => openClip(nextId)} />
        <span className="clip-bar-space" />
        {!clip.fileMissing && (
          <>
            {!picture && <Button tone="primary" icon={<Scissors />} disabled={!editable} onClick={() => actions.edit(clip)}>Edit</Button>}
            <Button icon={<Copy />} onClick={() => actions.copy([clip])}>{picture ? 'Copy picture' : 'Copy file'}</Button>
            <IconButton label={actions.names.show} icon={<FolderOpen />} onClick={() => actions.showInFolder(clip)} />
          </>
        )}
        <IconButton
          label={clip.favourite ? 'Remove from favourites' : 'Add to favourites'} aria-pressed={clip.favourite}
          icon={<Star weight={clip.favourite ? 'fill' : 'regular'} />} onClick={() => actions.favourite([clip], !clip.favourite)}
        />
        <IconButton label={clip.fileMissing ? 'Remove from library' : 'Delete'} icon={<Trash />} onClick={remove} />
        <IconButton label="More" icon={<DotsThree weight="bold" />} aria-haspopup="menu" aria-expanded={more.isOpen} onClick={more.open} />
      </header>
      <div className="clip-body">
        <section className="clip-viewer" ref={viewer} aria-label={picture ? 'Picture' : 'Player'} data-full={full || undefined} data-idle={(idle && player.playing) || undefined}>
          {clip.fileMissing ? (
            <Missing clip={clip} actions={actions} onRemove={remove} />
          ) : picture ? (
            <Picture clip={clip} />
          ) : (
            <>
              <Screen>
                <video
                  ref={player.ref} src={mediaUrl('video', clip.id)} poster={clip.hasThumbnail && startMs === 0 ? mediaUrl('thumb', clip.id) : undefined}
                  autoPlay={startMs === 0} loop={player.loop} playsInline onClick={player.toggle} onDoubleClick={toggleFull}
                />
                {player.failed && <Unplayable clip={clip} actions={actions} onRetry={player.reload} />}
              </Screen>
              {playable && <PlayerControls clip={clip} player={player} full={full} onFull={toggleFull} onSaveFrame={saveFrame} onCopyFrame={copyFrame} help={<KeyHelp mode="watch" />} />}
            </>
          )}
        </section>
        <Details clip={clip} actions={actions} player={playable ? player : null} onMark={mark} />
      </div>
      {more.menu}
      {actions.dialogs}
    </>
  )
}

const Screen = ({ children }: { children: ReactNode }) => <div className="clip-screen">{children}</div>
