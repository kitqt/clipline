// The small signs on a clip: what kind it is, and anything about its file or Discord worth knowing at a glance.
import type { ReactNode } from 'react'
import { CloudArrowUp, DiscordLogo, DownloadSimple, EyeSlash, Image, Scissors, VideoCamera, Warning, WarningOctagon } from '@phosphor-icons/react'
import type { Clip, ClipKind, UploadErrorCode } from '@shared/types'

export const KIND_NAMES: Record<ClipKind, { one: string; many: string; icon: ReactNode }> = {
  clip: { one: 'Clip', many: 'Clips', icon: null },
  recording: { one: 'Recording', many: 'Recordings', icon: <VideoCamera weight="fill" /> },
  trim: { one: 'Edited', many: 'Edited', icon: <Scissors weight="bold" /> },
  import: { one: 'Imported', many: 'Imported', icon: <DownloadSimple weight="bold" /> },
  screenshot: { one: 'Screenshot', many: 'Screenshots', icon: <Image weight="fill" /> },
}

interface Sign {
  tone: 'good' | 'info' | 'warn' | 'bad'
  icon: ReactNode
  /** Nothing for what is as it should be: the sign alone is enough */
  word?: string
  tip: string
}

const WHY_NOT_SENT: Partial<Record<UploadErrorCode, string>> = {
  revoked: 'Sign in to Discord, then upload it again',
  not_connected: 'Sign in to Discord, then upload it again',
  no_channel: 'That server has no working clips channel. Right-click to check again',
  not_allowed: 'That server didn’t let you post. Right-click to try again',
}

function signOf({ fileMissing, black, upload: { state, progress, error, server } }: Clip): Sign | null {
  if (fileMissing) return { tone: 'bad', icon: <WarningOctagon weight="fill" />, word: 'File missing', tip: 'Its file was moved or deleted. Right-click to find it again or remove it' }
  if (state === 'uploading') return { tone: 'info', icon: <CloudArrowUp weight="fill" />, word: `${Math.round(progress * 100)}%`, tip: `Uploading to ${server?.name ?? 'Discord'}` }
  if (state === 'failed') return { tone: 'bad', icon: <WarningOctagon weight="fill" />, word: 'Not sent', tip: (error && WHY_NOT_SENT[error]) ?? 'The upload failed. Right-click to try again' }
  if (black) return { tone: 'warn', icon: <EyeSlash weight="fill" />, word: 'Black', tip: 'There is nothing but black in it. Check the picture on the Scenes page' }
  switch (state) {
    case 'uploaded': return { tone: 'good', icon: <DiscordLogo weight="fill" />, tip: server ? `On Discord, in ${server.name}` : 'On Discord' }
    case 'queued': return {
      tone: 'info', icon: <CloudArrowUp />, word: 'Waiting',
      tip: error === 'offline' ? 'Waiting for the internet' : error === 'rate_limited' ? 'Discord asked to wait a moment' : 'Waiting to upload',
    }
    case 'too_big': return { tone: 'warn', icon: <Warning weight="fill" />, word: 'Too big', tip: 'Too big for Discord. Right-click to upload a smaller copy' }
    default: return null
  }
}

export function StateSign({ clip }: { clip: Clip }) {
  const sign = signOf(clip)
  if (!sign) return null
  return (
    <span className="badge lib-sign" data-tone={sign.tone} data-tip={sign.tip} aria-label={sign.word ? undefined : sign.tip} role={sign.word ? undefined : 'img'}>
      {sign.icon}
      {sign.word}
    </span>
  )
}

/** Plain clips are what the library is made of, so only the others say what they are. */
export function KindSign({ clip }: { clip: Clip }) {
  const { icon, one } = KIND_NAMES[clip.kind]
  return icon && <span className="lib-kind" data-tip={one} role="img" aria-label={one}>{icon}</span>
}

/** Marked moments, as ticks along the bottom of the picture. */
export function Marks({ clip: { markers, durationMs } }: { clip: Clip }) {
  if (!markers.length || !durationMs) return null
  return (
    <span className="lib-marks" role="img" aria-label={markers.length === 1 ? '1 marked moment' : `${markers.length} marked moments`}>
      {markers.map((marker) => <i key={marker} style={{ left: `${(marker / durationMs) * 100}%` }} />)}
    </span>
  )
}
