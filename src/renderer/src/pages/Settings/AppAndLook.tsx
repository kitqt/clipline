import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Check, FileArrowDown, FileArrowUp, FolderOpen } from '@phosphor-icons/react'
import type { Accent, SettingsBackup, Theme } from '@shared/types'
import { Button, Dialog, Switch } from '@/components/ui'
import { Mark } from '@/shell/Brand'
import { call } from '@/lib/api'
import { formatWhen } from '@/lib/format'
import { useApp } from '@/lib/store'
import { whenInSentence } from '@/lib/words'
import { entryOf, say, type ItemId } from './catalog'
import { useData } from './data'
import { Facts, Panel, Setting } from './parts'
import { ResetDialog } from './ResetDialog'
import { capital } from './values'
import './look.css'

const THEMES: { value: Theme; label: string }[] = [
  { value: 'dark', label: 'Dark' }, { value: 'black', label: 'Black' }, { value: 'light', label: 'Light' }, { value: 'system', label: 'Like the computer' },
]
const PALETTES: Accent[] = ['glacier', 'afterglow', 'apex', 'velvet', 'green']
const CLASSIC: Accent[] = ['blue', 'violet', 'orange', 'pink', 'grey']

function ThemeChoice() {
  const { now: { settings }, change } = useData()
  return (
    <Setting id="theme" wide>
      <div className="look-themes" role="radiogroup" aria-label="Theme">
        {THEMES.map(({ value, label }) => (
          <label key={value}>
            <input type="radio" name="theme" checked={settings.theme === value} onChange={() => change({ theme: value })} />
            <span className="look-preview" aria-hidden="true">
              {(value === 'system' ? (['light', 'dark'] as const) : [value]).map((look) => (
                <span key={look} data-look={look}><i /><b><em /><em /><em /></b></span>
              ))}
            </span>
            {label}
          </label>
        ))}
      </div>
    </Setting>
  )
}

function AccentChoice() {
  const { now: { settings }, change } = useData()
  return (
    <Setting id="accent" wide>
      <div role="radiogroup" aria-label="Colour palette">
        <div className="look-palettes">
          {PALETTES.map((accent) => (
            <label key={accent} data-palette={accent}>
              <input type="radio" name="accent" value={accent} checked={settings.accent === accent} onChange={() => change({ accent })} />
              <span aria-hidden="true"><i /><i /><i /></span>
              {accent === 'green' ? 'Original mint' : capital(accent)}
              {settings.accent === accent && <Check weight="bold" aria-hidden="true" />}
            </label>
          ))}
        </div>
        <div className="look-accents">
          <span>Classic colours</span>
          {CLASSIC.map((accent) => (
            <label key={accent} data-look-accent={accent} data-tip={capital(accent)}>
              <input type="radio" name="accent" value={accent} aria-label={capital(accent)} checked={settings.accent === accent} onChange={() => change({ accent })} />
              {settings.accent === accent && <Check weight="bold" />}
            </label>
          ))}
        </div>
      </div>
    </Setting>
  )
}

const toggle = (id: ItemId, key: 'previewOnHover' | 'launchAtLogin' | 'closeToTray') =>
  function Toggle() {
    const { about, now: { settings }, change } = useData()
    return (
      <Setting id={id}>
        <Switch label={say(entryOf(id).title, about)} checked={settings[key]} onChange={(on) => change({ [key]: on })} />
      </Setting>
    )
  }

/* ---------- Copies and moving ---------- */

const SHOWN = 3

function Backups() {
  const { attempt, toast } = useApp()
  const [backups, setBackups] = useState<SettingsBackup[] | null>(null)
  const [all, setAll] = useState(false)
  const [chosen, setChosen] = useState<SettingsBackup | null>(null)
  const load = useCallback(() => void call('settings:backups').then(setBackups, () => setBackups([])), [])
  useEffect(load, [load])
  const restore = async ({ id, createdAt }: SettingsBackup): Promise<void> => {
    setChosen(null)
    if (!(await attempt(() => call('settings:restore', id)))) return
    toast({ tone: 'success', message: `Everything is as it was ${whenInSentence(createdAt, Date.now())}.` })
    load()
  }
  return (
    <Setting id="backups" below={backups && (
      <>
        {backups.length ? (
          <ul className="set-list">
            {backups.slice(0, all ? undefined : SHOWN).map((backup) => (
              <li key={backup.id}><span>{formatWhen(backup.createdAt)}</span><Button aria-label={`Restore the copy from ${whenInSentence(backup.createdAt, Date.now())}`} onClick={() => setChosen(backup)}>Restore</Button></li>
            ))}
          </ul>
        ) : <p className="set-soft">There is no copy yet. The first one is made when you change something.</p>}
        {!all && backups.length > SHOWN && <Button tone="quiet" onClick={() => setAll(true)}>Show {backups.length - SHOWN} more</Button>}
        {chosen && (
          <Dialog
            title="Go back to this copy?" onClose={() => setChosen(null)}
            actions={<><Button data-autofocus="" onClick={() => setChosen(null)}>Cancel</Button><Button tone="primary" onClick={() => void restore(chosen)}>Restore</Button></>}
          >
            <p>Settings, scenes and sound become what they were {whenInSentence(chosen.createdAt, Date.now())}. What you have now is kept as a new copy first.</p>
          </Dialog>
        )}
      </>
    )} />
  )
}

function Move() {
  const { attempt, toast } = useApp()
  const [busy, setBusy] = useState(false)
  const run = async (action: () => Promise<string | null | undefined>): Promise<void> => {
    setBusy(true)
    const message = await action()
    setBusy(false)
    if (message) toast({ tone: 'success', message })
  }
  const exportFile = () => run(async () => (await attempt(() => call('settings:exportFile'))) && 'Your settings are saved in a file. Open it on the other computer with “Import”.')
  const importFile = () => run(async () => (await attempt(() => call('settings:importFile'))) && 'Your settings now come from that file. The ones from before are kept as an earlier copy.')
  return (
    <Setting id="move">
      <div className="set-buttons">
        <Button icon={<FileArrowUp />} disabled={busy} onClick={() => void exportFile()}>Export…</Button>
        <Button icon={<FileArrowDown />} disabled={busy} onClick={() => void importFile()}>Import…</Button>
      </div>
    </Setting>
  )
}

function ResetAll() {
  const { changed } = useData()
  const [asking, setAsking] = useState(false)
  return (
    <Setting id="resetAll" note={changed.length === 0 && 'Everything is at its default already.'}>
      <Button tone="danger" disabled={!changed.length} onClick={() => setAsking(true)}>Reset…</Button>
      {asking && <ResetDialog title="Reset all settings?" keys={changed} onClose={() => setAsking(false)} />}
    </Setting>
  )
}

function SetupAgain() {
  const { updateSettings } = useApp()
  const [asking, setAsking] = useState(false)
  const close = (): void => setAsking(false)
  return (
    <Setting id="setupAgain">
      <Button onClick={() => setAsking(true)}>Start setup…</Button>
      {asking && (
        <Dialog
          title="Go through setup again?" onClose={close}
          actions={<><Button data-autofocus="" onClick={close}>Cancel</Button><Button tone="primary" onClick={() => (close(), void updateSettings({ setupComplete: false }))}>Start setup</Button></>}
        >
          <p>It takes the place of this window until you are through. Your clips and what you have set up are kept.</p>
        </Dialog>
      )}
    </Setting>
  )
}

function Report() {
  const { attempt, toast } = useApp()
  const [busy, setBusy] = useState(false)
  const save = async (): Promise<void> => {
    setBusy(true)
    const path = await attempt(() => call('app:saveReport'))
    setBusy(false)
    if (path) toast({ tone: 'success', message: 'Report saved. You can attach it when you ask for help.' })
  }
  return <Setting id="report"><Button disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save report…'}</Button></Setting>
}

function Logs() {
  const { attempt } = useApp()
  return <Setting id="logs"><Button icon={<FolderOpen />} onClick={() => void attempt(() => call('app:openLogs'))}>Open folder</Button></Setting>
}

export const APP = {
  theme: ThemeChoice, accent: AccentChoice, previewOnHover: toggle('previewOnHover', 'previewOnHover'),
  launchAtLogin: toggle('launchAtLogin', 'launchAtLogin'), closeToTray: toggle('closeToTray', 'closeToTray'),
  backups: Backups, move: Move, resetAll: ResetAll, setupAgain: SetupAgain, report: Report, logs: Logs,
}

export function AppAside() {
  const { info } = useApp()
  return (
    <Panel title={`About ${info.name}`}>
      <div className="set-about">
        <Mark size={40} />
        <div><strong>{info.name}</strong><span>Version {info.version}</span></div>
      </div>
      <Facts rows={[['Licence', <Out to="https://www.gnu.org/licenses/gpl-3.0.html">GPL-3.0 or later</Out>]]} />
      <p className="set-aside-text">
        Recording is built on the open-source engine of <Out to="https://obsproject.com">OBS Studio</Out>, through{' '}
        <Out to="https://github.com/streamlabs/obs-studio-node">obs-studio-node</Out> by Streamlabs. Videos are cut and converted with <Out to="https://ffmpeg.org">FFmpeg</Out>.
      </p>
    </Panel>
  )
}

function Out({ to, children }: { to: string; children: ReactNode }) {
  return <a href={to} target="_blank" rel="noreferrer">{children}</a>
}
