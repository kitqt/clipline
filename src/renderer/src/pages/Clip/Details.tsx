// What is known about the clip, and what can be done with it, next to the player.
import { useEffect, useState, type ReactNode } from 'react'
import { BookmarkSimple, FolderSimplePlus, Trash } from '@phosphor-icons/react'
import { trackNames } from '@shared/clips'
import { openServers, placeName } from '@shared/discord'
import type { Clip } from '@shared/types'
import { EditableTitle } from '@/components/EditableTitle'
import { Button, IconButton, Note, Select } from '@/components/ui'
import type { ClipActions } from '@/components/useClipActions'
import { call } from '@/lib/api'
import { ACTION_LABELS, discordStatus, type StatusAction } from '@/lib/discordStatus'
import { formatSize, formatWhen } from '@/lib/format'
import { useJobProgress } from '@/lib/live'
import { likelyServer, sureServer } from '@/lib/servers'
import { useApp } from '@/lib/store'
import { lengthInWords, timeWithTenths, whenInSentence } from '@/lib/words'
import { useVideoTime, type Player } from './usePlayer'

interface Props {
  clip: Clip
  actions: ClipActions
  /** Null while there is nothing to play */
  player: Player | null
  onMark: (ms: number) => void
}

export function Details({ clip, actions, player, onMark }: Props) {
  const { go } = useApp()
  return (
    <aside className="clip-side" aria-label="About this clip">
      <div className="clip-part clip-headline">
        <EditableTitle title={clip.title} onRename={(title) => actions.rename(clip, title)} />
        <p>{clip.app ? `${clip.app}, ${whenInSentence(clip.createdAt, Date.now())}` : formatWhen(clip.createdAt)}</p>
      </div>
      {clip.black && !clip.fileMissing && (
        <div className="clip-part">
          <Note tone="warn">
            This clip is black. Clipline could not see your screen or game when it was saved.
            <Button onClick={() => go('scenes')}>Check what is captured</Button>
          </Note>
        </div>
      )}
      <Discord clip={clip} actions={actions} />
      {player && (clip.kind === 'recording' || clip.markers.length > 0) && <Moments clip={clip} player={player} onMark={onMark} />}
      <Facts clip={clip} />
      <Collections clip={clip} actions={actions} />
    </aside>
  )
}

function Part({ title, extra, children }: { title: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <section className="clip-part" aria-label={title}>
      <header><h2>{title}</h2>{extra}</header>
      {children}
    </section>
  )
}

const POSTS: StatusAction[] = ['upload', 'uploadNow', 'again', 'retry']
const MAIN: StatusAction[] = ['upload', 'uploadNow', 'retry', 'connect', 'reconnect', 'check', 'shrink']
const MESSAGE_MAX = 500

function Discord({ clip, actions }: { clip: Clip; actions: ClipActions }) {
  const { discord, settings, attempt } = useApp()
  const [message, setMessage] = useState('')
  const [chosen, setChosen] = useState('')
  const shrinking = useJobProgress(clip.id)
  const { state, progress } = clip.upload
  // The message is on its way now, so the next one starts empty.
  useEffect(() => {
    if (state === 'queued' || state === 'uploading') setMessage('')
  }, [state])
  const status = discordStatus(clip, { discord, limitBytes: actions.limitBytes, autoUpload: settings.autoUpload, now: Date.now() })
  if (!status.text) return null
  const { actions: ways } = status
  const servers = openServers(discord)
  // "Another server" asks by itself.
  const choice = servers.length > 1 && !ways.includes('elsewhere') && ways.some((way) => way === 'shrink' || POSTS.includes(way))
  const serverId = servers.find(({ id }) => id === chosen)?.id ?? sureServer(clip, discord) ?? likelyServer(discord) ?? ''
  if (shrinking !== null) {
    return (
      <Part title="Discord">
        <p aria-live="off">Making a smaller copy, {Math.round(shrinking * 100)}% done. It uploads as soon as it is ready.</p>
        <Bar value={shrinking} />
        <div className="clip-side-buttons"><Button onClick={() => void attempt(() => call('edit:cancel', clip.id))}>Cancel</Button></div>
      </Part>
    )
  }
  return (
    <Part title="Discord">
      <p data-tone={status.tone} aria-live={state === 'uploading' ? 'off' : 'polite'}>{status.text}</p>
      {state === 'uploading' && <Bar value={progress} />}
      {choice && (
        <Select
          label="Post in" value={serverId} onChange={setChosen}
          options={[...(serverId ? [] : [{ value: '', label: 'Choose a server' }]), ...servers.map((server) => ({ value: server.id, label: placeName(server) }))]}
        />
      )}
      {ways.some((way) => POSTS.includes(way)) && (
        <textarea
          className="input" rows={2} maxLength={MESSAGE_MAX} aria-label="Message to post with it" placeholder="Message to post with it (optional)" value={message}
          onChange={(event) => setMessage(event.target.value)}
        />
      )}
      <div className="clip-side-buttons">
        {ways.map((way, index) => (
          <Button
            key={way} tone={index === 0 && MAIN.includes(way) ? 'primary' : 'default'}
            onClick={() => actions.onDiscord[way](clip, { message: message.trim() || undefined, serverId: choice ? serverId || undefined : undefined })}
          >
            {ACTION_LABELS[way]}
          </Button>
        ))}
      </div>
    </Part>
  )
}

const Bar = ({ value }: { value: number }) => (
  <div className="progress" role="progressbar" aria-label="Progress" aria-valuenow={Math.round(value * 100)}><div style={{ transform: `scaleX(${value})` }} /></div>
)

function Moments({ clip, player, onMark }: { clip: Clip; player: Player; onMark: (ms: number) => void }) {
  const { attempt } = useApp()
  const { markers } = clip
  // The last one that was passed
  const current = useVideoTime(player.ref, (ms) => markers.findLastIndex((marker) => marker <= ms + 50))
  const remove = (ms: number): void => void attempt(() => call('library:setMarkers', clip.id, markers.filter((marker) => marker !== ms)))
  return (
    <Part title="Moments" extra={<Button tone="quiet" icon={<BookmarkSimple />} onClick={() => onMark(player.at())}>Mark this moment</Button>}>
      {markers.length === 0 ? (
        <p>Mark the good moments, and you can jump straight to them.</p>
      ) : (
        <ul className="clip-moments">
          {markers.map((ms, index) => (
            <li key={ms} data-current={index === current || undefined}>
              <button type="button" aria-current={index === current || undefined} onClick={() => player.seek(ms)}>
                <span>Moment {index + 1}</span>
                <span>{timeWithTenths(ms)}</span>
              </button>
              <IconButton label={`Remove the mark at ${timeWithTenths(ms)}`} icon={<Trash />} onClick={() => remove(ms)} />
            </li>
          ))}
        </ul>
      )}
    </Part>
  )
}

const CODECS: Record<string, string> = { h264: 'H.264', hevc: 'HEVC', av1: 'AV1', vp9: 'VP9', vp8: 'VP8' }

function soundInWords(clip: Clip): string {
  if (trackNames(clip).length === 3) return 'Computer and microphone, also kept apart'
  return clip.audioTracks === 0 ? 'None' : clip.audioTracks === 1 ? 'Everything in one track' : `${clip.audioTracks} tracks`
}

function Facts({ clip }: { clip: Clip }) {
  const { clips, openClip, settings } = useApp()
  const source = clip.sourceClipId ? clips.find(({ id }) => id === clip.sourceClipId) : undefined
  const video = clip.kind !== 'screenshot'
  const saved = new Date(clip.createdAt).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
  const rows: [string, ReactNode][] = [
    [clip.kind === 'recording' ? 'Recorded' : 'Saved', saved],
    ['App', clip.app ?? 'Not known'],
    ...(video ? [['Length', clip.durationMs ? lengthInWords(clip.durationMs, clip.durationMs < 10_000) : 'Not known'] as [string, ReactNode]] : []),
    ['Size', formatSize(clip.sizeBytes)],
    ['Picture', `${clip.width} × ${clip.height}${clip.fps ? `, ${Math.round(clip.fps)} fps` : ''}`],
    ...(video ? [['Sound', soundInWords(clip)] as [string, ReactNode]] : []),
    ...(settings.advanced && clip.codec ? [['Format', CODECS[clip.codec] ?? clip.codec.toUpperCase()] as [string, ReactNode]] : []),
    ...(source ? [['Made from', <button type="button" className="clip-link" onClick={() => openClip(source.id)}>{source.title}</button>] as [string, ReactNode]] : []),
    ['File', <span className="clip-file" data-tip={clip.filePath}>{clip.filePath.split(/[\\/]/).at(-1)}</span>],
  ]
  return (
    <Part title="Details">
      <dl className="clip-facts-list">
        {rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl>
    </Part>
  )
}

function Collections({ clip, actions }: { clip: Clip; actions: ClipActions }) {
  const { collections } = useApp()
  const inside = collections.filter(({ id }) => clip.collectionIds.includes(id))
  return (
    <Part title="Collections" extra={<Button tone="quiet" icon={<FolderSimplePlus />} onClick={() => actions.collect([clip])}>{inside.length ? 'Change' : 'Add'}</Button>}>
      {inside.length ? <ul className="clip-collections">{inside.map(({ id, name }) => <li key={id}>{name}</li>)}</ul> : <p>Not in a collection. Clips in one are never cleaned up automatically.</p>}
    </Part>
  )
}
