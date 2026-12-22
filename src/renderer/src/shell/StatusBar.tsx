// The quiet line at the bottom: how clips are written, how the recorder is doing and how much room is left.
import type { ReactNode } from 'react'
import { HardDrives, Warning } from '@phosphor-icons/react'
import type { CaptureWarning, VideoCodec } from '@shared/types'
import { formatSize, lengthInWords } from '@/lib/format'
import { useQuality, useStats, useStorage } from '@/lib/live'
import { useApp } from '@/lib/store'
import { BufferSwitch, SceneChoice } from './CommandBar'
import './StatusBar.css'

const CODECS: Record<VideoCodec, string> = { h264: 'H.264', hevc: 'HEVC', av1: 'AV1' }

export function StatusBar() {
  const { engine, settings, go, page } = useApp()
  const { clip, clipBytes, recordingBytesPerHour } = useQuality()
  const stats = useStats()
  const storage = useStorage()
  const { height, fps } = engine.output ?? clip
  const free = stats?.diskFreeBytes ?? storage?.diskFreeBytes ?? null
  const lost = stats ? Math.max(stats.renderLostPercent, stats.encodeLostPercent) : 0
  return (
    <footer className="foot" aria-label="Recorder">
      <BufferSwitch />
      <div className="foot-line" />
      {page !== 'home' && <SceneChoice />}
      <button type="button" data-tip="How clips are written. Click to change it" onClick={() => go('settings', 'quality')}>
        {height}p · {fps} fps
        {settings.advanced && <span>{CODECS[engine.output?.codec ?? clip.codec]}</span>}
        {settings.advanced && engine.encoder && <span>{engine.encoder.replace(/ \(.*\)$/, '')}</span>}
      </button>
      <button type="button" data-tip={`${lengthInWords(settings.clipLengthSec * 1000)} at this quality. Click to change it`} onClick={() => go('settings', 'clips')}>
        ~{formatSize(clipBytes)} per clip
      </button>
      {engine.warnings.map((warning) => <Alert key={warning} warning={warning} />)}
      <div className="foot-space" />
      {stats && engine.state === 'ready' && (settings.advanced || lost > 1) && (
        <>
          <Fact tip="How much of the processor everything on this computer uses">CPU {Math.round(stats.cpuPercent)}%</Fact>
          {settings.advanced && <Fact tip="Memory the recorder uses">{formatSize(stats.memoryMb * 1024 * 1024)}</Fact>}
          <Fact tip={`Pictures per second right now, out of ${fps}`} bad={stats.fps < fps * 0.9}>{stats.fps.toFixed(stats.fps % 1 ? 1 : 0)} fps</Fact>
          <Fact tip="Pictures that were lost because the computer was too busy" bad={lost > 1}>{lost < 0.1 ? 'None' : `${lost.toFixed(1)}%`} lost</Fact>
        </>
      )}
      {free !== null && (
        <button type="button" data-tip={`Room for about ${Math.max(1, Math.round(free / recordingBytesPerHour))} h of recording. Click to manage storage`} onClick={() => go('settings', 'storage')}>
          <HardDrives />
          {formatSize(free)} free
        </button>
      )}
    </footer>
  )
}

function Fact({ tip, bad, children }: { tip: string; bad?: boolean; children: ReactNode }) {
  return <span className="foot-fact" data-tip={tip} data-bad={bad || undefined}>{children}</span>
}

const ALERTS: Record<CaptureWarning, { text: string; section: string }> = {
  disk_low: { text: 'Your disk is nearly full', section: 'storage' },
  struggling: { text: 'Your computer can’t keep up, so clips may stutter', section: 'quality' },
  mic_silent: { text: 'Your microphone is silent', section: 'sound' },
}

function Alert({ warning }: { warning: CaptureWarning }) {
  const { go } = useApp()
  const { text, section } = ALERTS[warning]
  return (
    <button type="button" className="foot-alert" data-tip="Click to fix it" onClick={() => go('settings', section)}>
      <Warning weight="fill" />
      {text}
    </button>
  )
}
