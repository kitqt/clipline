import { useMemo, useState } from 'react'
import { File, Folder, FolderOpen, MagnifyingGlass } from '@phosphor-icons/react'
import { isProtected } from '@shared/clips'
import { DISK_LOW_BYTES } from '@shared/constants'
import type { Clip, Organise } from '@shared/types'
import { Button, Dialog, Note, Segmented, Switch } from '@/components/ui'
import { call } from '@/lib/api'
import { formatSize, formatWhen, placeNames } from '@/lib/format'
import { useApp } from '@/lib/store'
import { diskShares, sizeOf, wouldDelete, type Limits } from './cleanup'
import { useData } from './data'
import { Facts, NumberField, Panel, Setting, TokenField } from './parts'
import { FILE_TOKENS, fileNameExample, patternProblem, subfolderExample } from './tokens'

const count = (clips: number): string => `${clips.toLocaleString('en')} ${clips === 1 ? 'clip' : 'clips'}`

function Space() {
  const { storage } = useData()
  if (!storage) return <Setting id="space" />
  const { clipBytes, clipCount, protectedBytes, diskFreeBytes, diskTotalBytes } = storage
  if (diskFreeBytes === null || !diskTotalBytes) {
    return (
      <Setting id="space" below={
        <Note tone="warn">The disk with your clips folder cannot be read. If it is an external one, plug it in. Otherwise choose a different folder below.</Note>
      } />
    )
  }
  const shares = diskShares({ clipBytes, protectedBytes, diskFreeBytes, diskTotalBytes })
  const parts = [
    { id: 'kept', name: 'Favourites and collections', bytes: protectedBytes },
    { id: 'clips', name: 'Other clips', bytes: clipBytes - protectedBytes },
    { id: 'other', name: 'Everything else', bytes: Math.max(0, diskTotalBytes - diskFreeBytes - clipBytes) },
    { id: 'free', name: 'Free', bytes: diskFreeBytes },
  ] as const
  return (
    <Setting id="space" note={`${count(clipCount)} take ${formatSize(clipBytes)}. The disk has ${formatSize(diskTotalBytes)} in all.`} below={
      <>
        <div className="set-disk" aria-hidden="true">
          {parts.map(({ id, name, bytes }) => shares[id] > 0 && <div key={id} data-part={id} data-tip={`${name}: ${formatSize(bytes)}`} style={{ flexGrow: shares[id] }} />)}
        </div>
        <ul className="set-disk-key">
          {parts.map(({ id, name, bytes }) => <li key={id} data-part={id}>{name}<span>{bytes ? formatSize(bytes) : 'Nothing'}</span></li>)}
        </ul>
        {diskFreeBytes < DISK_LOW_BYTES && <Note tone="warn">The disk is nearly full. Recording stops by itself when less than 1 GB is left, so delete something or choose a folder on another disk.</Note>}
      </>
    } />
  )
}

function SaveFolder() {
  const { now: { settings }, change } = useData()
  const { attempt } = useApp()
  const choose = async (): Promise<void> => {
    const saveFolder = await attempt(() => call('settings:chooseFolder'))
    if (saveFolder) change({ saveFolder })
  }
  return (
    <Setting id="saveFolder" note={<span className="set-path">{settings.saveFolder}</span>}>
      <div className="set-buttons">
        <Button onClick={() => void attempt(() => call('library:openFolder'))}>Open</Button>
        <Button icon={<FolderOpen />} onClick={() => void choose()}>Change</Button>
      </div>
    </Setting>
  )
}

/** The newest clips with a known program, or two made-up ones, to show names with. */
function samples(clips: Clip[]): { when: number; app: string }[] {
  const real = clips.filter((clip): clip is Clip & { app: string } => clip.kind === 'clip' && !!clip.app).slice(0, 3)
  return real.length ? real.map(({ createdAt, app }) => ({ when: createdAt, app })) : [{ when: Date.now(), app: 'Minecraft' }]
}

function Organised() {
  const { now: { settings }, change } = useData()
  const { clips } = useApp()
  const { when, app } = samples(clips)[0]!
  const folder = subfolderExample(settings.organise, when, app)
  return (
    <Setting id="organise" note={folder ? `The next one could go to “${folder}”.` : 'All of them lie side by side.'}>
      <Segmented<Organise>
        label="Sort new clips into folders" value={settings.organise} onChange={(organise) => change({ organise })}
        options={[{ value: 'none', label: 'No' }, { value: 'month', label: 'By month' }, { value: 'app', label: 'By game or app' }]}
      />
    </Setting>
  )
}

function FileName() {
  const { now: { settings }, change } = useData()
  const { clips } = useApp()
  const { when, app } = samples(clips)[0]!
  return (
    <Setting id="fileName" wide>
      <TokenField label="File names" value={settings.fileName} tokens={FILE_TOKENS} maxLength={120} check={patternProblem} onChange={(fileName) => change({ fileName })}>
        {(pattern) => (
          <p className="set-example">
            <span>{fileNameExample(pattern, when, app)}.mp4</span>
            {pattern.includes('{app}') && <span>{fileNameExample(pattern, when, null)}.mp4<small>when the game is not known</small></span>}
          </p>
        )}
      </TokenField>
    </Setting>
  )
}

function Rescan() {
  const { attempt, toast } = useApp()
  const [busy, setBusy] = useState(false)
  const run = async (): Promise<void> => {
    setBusy(true)
    const found = await attempt(() => call('library:rescan'))
    setBusy(false)
    if (found !== undefined) toast(found ? { tone: 'success', message: `${count(found)} added to your library.` } : { tone: 'info', message: 'No new videos in the clips folder.' })
  }
  return (
    <Setting id="rescan">
      <Button icon={<MagnifyingGlass />} disabled={busy} onClick={() => void run()}>{busy ? 'Looking…' : 'Look now'}</Button>
    </Setting>
  )
}

/* ---------- Limits ---------- */

const START_GB = 50
const START_DAYS = 30

/** A limit that would delete something soon is only set after a question, because typing "5" on the way to "50" must not cost anyone their clips. */
function useLimit(name: keyof Limits, start: number) {
  const { about, now: { settings }, change } = useData()
  const { clips } = useApp()
  const [draft, setDraft] = useState<number | null>(null)
  const [asking, setAsking] = useState<number | null>(null)
  const saved = settings[name]
  const effect = (value: number | null) => wouldDelete(clips, { storageLimitGb: settings.storageLimitGb, deleteAfterDays: settings.deleteAfterDays, [name]: value }, Date.now())
  const apply = (value: number | null): void => {
    setDraft(null)
    setAsking(null)
    change({ [name]: value })
  }
  const choose = (value: number | null): void => {
    const more = value !== null && effect(value).count > effect(saved).count
    if (more) setAsking(value)
    else apply(value)
  }
  const cancel = (): void => {
    setAsking(null)
    setDraft(null)
  }
  const shown = asking ?? draft ?? saved
  const { count: number, bytes } = effect(shown)
  const place = settings.deleteForGood ? 'They are deleted for good.' : `They go to the ${placeNames(about.platform).trash}.`
  return {
    on: saved !== null || asking !== null,
    value: asking ?? saved ?? start,
    note: shown === null ? null : number
      ? <span className="set-warn">Right now that is {count(number)}, {formatSize(bytes)}.</span>
      : 'Right now nothing would be deleted.',
    toggle: (on: boolean) => choose(on ? start : null),
    choose,
    setDraft,
    dialog: asking !== null && (
      <Dialog
        title={`Delete ${count(effect(asking).count)}?`} onClose={cancel}
        actions={<><Button data-autofocus="" onClick={cancel}>Cancel</Button><Button tone="danger" onClick={() => apply(asking)}>Set limit and delete</Button></>}
      >
        <p>
          This limit already applies to {count(effect(asking).count)}, {formatSize(effect(asking).bytes)} in all. {place} It happens in the next few minutes, and from then on by itself.
        </p>
        <p>To keep a clip, make it a favourite or put it in a collection first.</p>
      </Dialog>
    ),
  }
}

function SizeLimit() {
  const { on, value, note, toggle, choose, setDraft, dialog } = useLimit('storageLimitGb', START_GB)
  return (
    <Setting id="storageLimit" note={note}>
      {on && <NumberField label="Limit" unit="GB" min={1} max={100_000} digits={1} step={10} value={value} onDraft={setDraft} onChange={choose} />}
      <Switch label="Limit how much space clips use" checked={on} onChange={toggle} />
      {dialog}
    </Setting>
  )
}

function AgeLimit() {
  const { on, value, note, toggle, choose, setDraft, dialog } = useLimit('deleteAfterDays', START_DAYS)
  return (
    <Setting id="deleteAfter" note={note}>
      {on && <NumberField label="Delete after" unit="days" min={1} max={3650} step={5} value={value} onDraft={setDraft} onChange={choose} />}
      <Switch label="Delete old clips" checked={on} onChange={toggle} />
      {dialog}
    </Setting>
  )
}

/* ---------- Deleting ---------- */

function ForGood() {
  const { about, now: { settings }, change } = useData()
  return (
    <Setting id="deleteForGood" note={settings.deleteForGood && <span className="set-warn">Now they skip it and cannot be brought back later.</span>}>
      <Segmented
        label="Deleted clips" value={settings.deleteForGood ? 'gone' : 'trash'}
        options={[{ value: 'trash', label: `Move to ${placeNames(about.platform).trash}` }, { value: 'gone', label: 'Delete for good' }]}
        onChange={(value) => change({ deleteForGood: value === 'gone' })}
      />
    </Setting>
  )
}

/** "until tomorrow at 14:05" */
function untilWhen(at: number): string {
  const date = new Date(at)
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return `${date.toDateString() === new Date().toDateString() ? 'today' : 'tomorrow'} at ${time}`
}

function Confirm() {
  const { now: { settings }, change } = useData()
  const { confirmDelete, confirmDeleteAfter } = settings
  const quiet = confirmDelete && confirmDeleteAfter !== null && confirmDeleteAfter > Date.now()
  return (
    <Setting id="confirmDelete" below={quiet && (
      <Note>
        Not asking until {untilWhen(confirmDeleteAfter)}, as you chose in the question.
        <Button onClick={() => change({ confirmDeleteAfter: null })}>Ask again now</Button>
      </Note>
    )}>
      <Switch label="Ask before deleting" checked={confirmDelete} onChange={(on) => change({ confirmDelete: on, confirmDeleteAfter: null })} />
    </Setting>
  )
}

export const STORAGE = {
  space: Space, saveFolder: SaveFolder, organise: Organised, fileName: FileName, rescan: Rescan, storageLimit: SizeLimit, deleteAfter: AgeLimit,
  deleteForGood: ForGood, confirmDelete: Confirm,
}

/** The clips folder as it would look with the newest clips in it. */
export function StorageAside() {
  const { now: { settings } } = useData()
  const { clips } = useApp()
  const { organise, fileName, saveFolder } = settings
  const folders = useMemo(() => {
    const all = new Map<string, string[]>()
    for (const { when, app } of samples(clips)) {
      const folder = subfolderExample(organise, when, app)
      all.set(folder, [...(all.get(folder) ?? []), `${fileNameExample(fileName, when, app)}.mp4`])
    }
    return [...all]
  }, [clips, organise, fileName])
  const kept = clips.filter((clip) => isProtected(clip) && !clip.fileMissing)
  const oldest = clips.findLast((clip) => !clip.fileMissing)
  return (
    <>
      <Panel title="How it looks in the folder">
        <ul className="set-tree">
          <li><Folder weight="fill" /><span className="set-cut">{saveFolder.split(/[\\/]/).filter(Boolean).at(-1)}</span></li>
          {folders.map(([folder, files]) => (
            <li key={folder} data-level={folder ? 1 : 0}>
              {folder && <div><Folder weight="fill" /><span className="set-cut">{folder}</span></div>}
              <ul>{files.map((file) => <li key={file}><File /><span className="set-cut" data-tip={file}>{file}</span></li>)}</ul>
            </li>
          ))}
        </ul>
        <p className="set-aside-text">Only new clips are named and sorted this way.</p>
      </Panel>
      <Panel title="Never deleted by limits">
        <Facts
          rows={[
            ['Favourites and collections', kept.length ? count(kept.length) : 'None yet'],
            ['They take', kept.length ? formatSize(sizeOf(kept)) : 'Nothing'],
            !!oldest && ['Oldest clip', formatWhen(oldest.createdAt)],
          ]}
        />
      </Panel>
    </>
  )
}
