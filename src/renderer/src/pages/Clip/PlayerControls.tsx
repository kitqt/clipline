import { useState, type ReactNode } from 'react'
import {
  Camera, CaretLineLeft, CaretLineRight, Copy, CornersIn, CornersOut, ImageSquare, Pause, PictureInPicture, Play, Repeat, SpeakerHigh, SpeakerLow, SpeakerX,
} from '@phosphor-icons/react'
import type { Clip } from '@shared/types'
import { useMenu } from '@/components/Menu'
import { IconButton, Select } from '@/components/ui'
import { timeWithTenths } from '@/lib/words'
import { Scrubber } from './Scrubber'
import { useVideoTime, type Player } from './usePlayer'

const RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2].map((value) => ({ value, label: `${value}×` }))

export function PlayerControls({ clip, player, full, onFull, onSaveFrame, onCopyFrame, help }: {
  clip: Clip
  player: Player
  full: boolean
  onFull: () => void
  onSaveFrame: () => void
  onCopyFrame: () => void
  help: ReactNode
}) {
  const frame = useMenu('This frame', () => [
    { label: 'Save this frame as a picture', icon: <ImageSquare />, onSelect: onSaveFrame },
    { label: 'Copy this frame', icon: <Copy />, onSelect: onCopyFrame },
  ], 'end')
  return (
    <div className="clip-controls">
      <Scrubber clip={clip} player={player} />
      <div className="clip-buttons">
        <Transport player={player} />
        <Time player={player} durationMs={clip.durationMs} />
        <span className="clip-bar-space" />
        {clip.audioTracks > 0 && <Volume player={player} />}
        <Select label="Speed" value={player.rate} options={RATES} onChange={player.setRate} />
        <IconButton label="Repeat" aria-pressed={player.loop} icon={<Repeat />} onClick={player.toggleLoop} />
        {!full && (
          <>
            <IconButton label="Picture of this frame" aria-haspopup="menu" aria-expanded={frame.isOpen} icon={<Camera />} onClick={frame.open} />
            {document.pictureInPictureEnabled && <PictureInPictureButton player={player} />}
            {help}
          </>
        )}
        <IconButton label={full ? 'Leave full screen' : 'Full screen'} icon={full ? <CornersIn /> : <CornersOut />} onClick={onFull} />
      </div>
      {frame.menu}
    </div>
  )
}

export function Transport({ player, onToggle = player.toggle }: { player: Player; onToggle?: () => void }) {
  return (
    <>
      <IconButton label="One picture back" icon={<CaretLineLeft />} onClick={() => player.step(-1)} />
      <IconButton label={player.playing ? 'Pause' : 'Play'} tone="default" icon={player.playing ? <Pause weight="fill" /> : <Play weight="fill" />} onClick={onToggle} />
      <IconButton label="One picture on" icon={<CaretLineRight />} onClick={() => player.step(1)} />
    </>
  )
}

function Time({ player, durationMs }: { player: Player; durationMs: number }) {
  const tenths = useVideoTime(player.ref, (ms) => Math.floor(Math.min(ms, durationMs) / 100))
  return (
    <span className="clip-time">
      {timeWithTenths(tenths * 100)} <span>/ {timeWithTenths(durationMs)}</span>
    </span>
  )
}

export function Volume({ player }: { player: Player }) {
  const silent = player.muted || player.volume === 0
  return (
    <span className="clip-volume">
      <IconButton
        label={silent ? 'Turn sound on' : 'Mute'} icon={silent ? <SpeakerX /> : player.volume < 0.5 ? <SpeakerLow /> : <SpeakerHigh />}
        onClick={player.volume === 0 ? () => player.setVolume(1) : player.toggleMute}
      />
      <input
        type="range" className="slider" aria-label="Volume" min={0} max={1} step={0.05} value={silent ? 0 : player.volume}
        onChange={(event) => player.setVolume(Number(event.target.value))}
      />
    </span>
  )
}

function PictureInPictureButton({ player }: { player: Player }) {
  const [busy, setBusy] = useState(false)
  const toggle = async (): Promise<void> => {
    setBusy(true)
    await (document.pictureInPictureElement ? document.exitPictureInPicture() : player.ref.current?.requestPictureInPicture())?.catch(() => undefined)
    setBusy(false)
  }
  return <IconButton label="Keep on top in a small window" disabled={busy} icon={<PictureInPicture />} onClick={() => void toggle()} />
}
