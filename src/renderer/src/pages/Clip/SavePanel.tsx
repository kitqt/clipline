import type { ReactNode } from 'react'
import { CheckCircle, Warning } from '@phosphor-icons/react'
import type { Clip, ExportFormat, ExportOptions } from '@shared/types'
import { Button, Progress, Segmented, Select } from '@/components/ui'
import { formatSize } from '@/lib/format'
import { useJobProgress } from '@/lib/live'
import { useApp } from '@/lib/store'
import { lengthInWords } from '@/lib/words'
import { expectedBytes, finishedMs, GIF_HEIGHTS, HEIGHTS, isPlainCut, looksSoft, SMALLER_MB, type Draft, type SaveChoices, type SizeChoice } from './draft'
import { fitOf } from './fit'
import { outputSize } from './shape'

const LONG_GIF_MS = 20_000

/** What the finished file will be like, and the buttons that make it. */
export function SavePanel({ clip, draft, limit, choices, onChoices, onlyTrim, untouched, jobId, onSave, onCancel }: {
  clip: Clip
  draft: Draft
  /** What Discord takes, in bytes */
  limit: number
  choices: SaveChoices
  onChoices: (choices: SaveChoices) => void
  onlyTrim: boolean
  /** Saving now would only make a copy */
  untouched: boolean
  jobId: string | null
  onSave: (to: ExportOptions['to']) => void
  onCancel: () => void
}) {
  const { settings, discord } = useApp()
  const progress = useJobProgress(jobId)
  if (jobId) {
    const done = progress ?? 0
    return (
      <section className="clip-save" aria-label="Saving">
        <h2>Saving</h2>
        <Progress value={done} label="Saving" />
        <div className="clip-save-line"><span>{done > 0 ? `${Math.round(done * 100)}% done` : 'Starting…'}</span><Button onClick={onCancel}>Cancel</Button></div>
        <p>You can leave this page. It carries on, and you are told when it is ready.</p>
      </section>
    )
  }

  const { format, size, maxHeight, fps } = choices
  const set = (patch: Partial<SaveChoices>): void => onChoices({ ...choices, ...patch })
  const original = outputSize(clip, draft.crop, null)
  const video = format === 'mp4'
  const length = finishedMs(draft)
  const bytes = expectedBytes(clip, draft, choices, limit)
  const fit = fitOf(bytes, limit)
  const soft = video && looksSoft(clip, draft, choices, limit)

  const formats: { value: ExportFormat; label: string }[] = [
    { value: 'mp4', label: 'MP4' }, { value: 'gif', label: 'GIF' }, ...(clip.audioTracks > 0 ? [{ value: 'mp3' as const, label: 'MP3' }] : []),
  ]
  const pick = (next: ExportFormat): void => onChoices({ format: next, size: 'original', maxHeight: next === 'gif' ? Math.min(360, original.height) : null, fps: next === 'gif' ? 15 : null })
  const sizes: { value: SizeChoice; label: string }[] = [
    { value: 'original', label: 'Original quality' },
    { value: 'discord', label: `Fits Discord (${formatSize(limit)})` },
    ...SMALLER_MB.filter((mb) => mb * 1024 * 1024 !== limit).map((mb) => ({ value: mb, label: `Up to ${mb} MB` })),
  ]
  // GIFs have no "original": at full size they would be gigantic.
  const heights = [
    ...(video ? [{ value: 0, label: `Original (${original.height}p)` }] : []),
    ...(video ? HEIGHTS : GIF_HEIGHTS).filter((height) => height < original.height || (!video && height <= original.height)).map((height) => ({ value: height, label: `${height}p` })),
  ]
  const rates = video
    ? [{ value: 0, label: `Original${clip.fps ? ` (${Math.round(clip.fps)} fps)` : ''}` }, ...[60, 30].filter((rate) => rate < Math.round(clip.fps)).map((rate) => ({ value: rate, label: `${rate} fps` }))]
    : [{ value: 15, label: 'Normal (15 fps)' }, { value: 30, label: 'Smooth (30 fps)' }]
  const showRates = !video || (settings.advanced && rates.length > 1)

  return (
    <section className="clip-save" aria-label="Save">
      <h2>Export</h2>
      {!onlyTrim && (
        <>
          <Segmented label="What to save" value={format} options={formats} onChange={pick} />
          {video && <Field label="Size"><Select label="Size" value={size} options={sizes} onChange={(value) => set({ size: value })} /></Field>}
          {format !== 'mp3' && heights.length > 1 && (
            <Field label="Resolution"><Select label="Resolution" value={maxHeight ?? 0} options={heights} onChange={(height) => set({ maxHeight: height || null })} /></Field>
          )}
          {format !== 'mp3' && showRates && (
            <Field label="Motion"><Select label="Motion" value={fps ?? 0} options={rates} onChange={(rate) => set({ fps: (rate || null) as SaveChoices['fps'] })} /></Field>
          )}
        </>
      )}
      <div className="clip-save-line" aria-live="polite">
        <span><strong>{lengthInWords(length, true)}</strong>, about {formatSize(bytes)}</span>
        {video && discord && (
          <span className="badge" data-tone={fit === 'fits' ? 'good' : 'warn'}>
            {fit === 'fits' ? <CheckCircle weight="fill" /> : <Warning weight="fill" />}
            {fit === 'fits' ? 'Fits Discord' : fit === 'close' ? 'May not fit Discord' : 'Too big for Discord'}
          </span>
        )}
      </div>
      {soft && <p data-tone="warn">That is little room for this length, so the picture gets soft. A shorter clip stays sharper.</p>}
      {format === 'gif' && (length > LONG_GIF_MS ? <p data-tone="warn">GIFs have no sound and get large quickly. They work best under 20 seconds.</p> : <p>GIFs have no sound.</p>)}
      <div className="clip-save-buttons">
        {video ? (
          <>
            <Button tone="primary" size="l" disabled={untouched} onClick={() => onSave('library')}>Save as new clip</Button>
            <Button size="l" disabled={untouched} data-tip="Choose a place for it. It stays out of the library" onClick={() => onSave('file')}>Export file…</Button>
          </>
        ) : (
          <Button tone="primary" size="l" onClick={() => onSave('file')}>Choose where to save it…</Button>
        )}
      </div>
      <p>
        {untouched ? 'Change something first. ' : ''}The original always stays as it is.
        {video && !untouched && isPlainCut(draft) && draft.parts[0]!.startMs > 0 && size === 'original' && !maxHeight && !fps && ' The new one may start up to a second earlier.'}
      </p>
    </section>
  )
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => <div className="clip-field"><span>{label}</span>{children}</div>
