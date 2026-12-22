import { useEffect, useRef, useState, type ComponentType, type KeyboardEvent } from 'react'
import {
  ArrowCounterClockwise, BellSimple, DiscordLogo, FilmSlate, HardDrives, Keyboard, MonitorPlay, SlidersHorizontal, SpeakerHigh, type Icon,
} from '@phosphor-icons/react'
import { Button, Empty, Note, PageHead, SearchField, Switch } from '@/components/ui'
import { useApp } from '@/lib/store'
import { APP, AppAside } from './AppAndLook'
import { ENTRIES, isSection, search, SECTIONS, sectionOf, type Entry, type ItemId, type SectionId } from './catalog'
import { CLIPS, ClipsAside } from './Clips'
import { SettingsDataProvider, useData } from './data'
import { DISCORD, DiscordAside } from './Discord'
import { NOTICES, NoticesAside } from './Notices'
import { Panel } from './parts'
import { QUALITY, QualityAside } from './Quality'
import { ResetDialog } from './ResetDialog'
import { SHORTCUTS, ShortcutsAside } from './Shortcuts'
import { SOUND, SoundAside } from './Sound'
import { STORAGE, StorageAside } from './Storage'
import './settings.css'

const ITEMS: Record<ItemId, ComponentType> = { ...CLIPS, ...QUALITY, ...SOUND, ...SHORTCUTS, ...STORAGE, ...DISCORD, ...NOTICES, ...APP }
/** What stands next to the settings of a section: what they add up to */
const LOOKS: Record<SectionId, { Sign: Icon; Aside: ComponentType }> = {
  clips: { Sign: FilmSlate, Aside: ClipsAside },
  quality: { Sign: MonitorPlay, Aside: QualityAside },
  sound: { Sign: SpeakerHigh, Aside: SoundAside },
  shortcuts: { Sign: Keyboard, Aside: ShortcutsAside },
  storage: { Sign: HardDrives, Aside: StorageAside },
  discord: { Sign: DiscordLogo, Aside: DiscordAside },
  notices: { Sign: BellSimple, Aside: NoticesAside },
  app: { Sign: SlidersHorizontal, Aside: AppAside },
}

/** Coming back to this page shows the section somebody was in. */
let lastSection: SectionId = 'clips'

export function SettingsPage() {
  const { wanted } = useApp()
  const [section, setSection] = useState<SectionId>(lastSection)
  const [query, setQuery] = useState('')
  const show = (id: SectionId): void => {
    lastSection = id
    setSection(id)
    setQuery('')
  }
  // Other pages can ask for one section, for example to sign in with Discord.
  useEffect(() => {
    if (wanted && isSection(wanted.section)) show(wanted.section)
  }, [wanted])
  const searching = query.trim() !== ''
  return (
    <SettingsDataProvider searching={searching}>
      <div className="set">
        <Index current={searching ? null : section} query={query} onQuery={setQuery} onShow={show} />
        {searching ? <Results query={query} onShow={show} /> : <Section key={section} id={section} />}
      </div>
    </SettingsDataProvider>
  )
}

function Index({ current, query, onQuery, onShow }: { current: SectionId | null; query: string; onQuery: (query: string) => void; onShow: (id: SectionId) => void }) {
  const { settings, updateSettings } = useApp()
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    const buttons = [...event.currentTarget.querySelectorAll('button')]
    buttons.at((buttons.indexOf(document.activeElement as HTMLButtonElement) + step) % buttons.length)?.focus()
  }
  return (
    <div className="set-index">
      <h2>Settings</h2>
      <SearchField label="Search settings" value={query} onChange={onQuery} />
      <nav aria-label="Settings" onKeyDown={onKeyDown}>
        {SECTIONS.map(({ id, title }) => {
          const { Sign } = LOOKS[id]
          return (
            <button key={id} type="button" aria-current={current === id ? 'true' : undefined} onClick={() => onShow(id)}>
              <Sign weight={current === id ? 'fill' : 'regular'} />
              {title}
            </button>
          )
        })}
      </nav>
      <label className="set-advanced">
        <span>Advanced settings</span>
        <Switch label="Show advanced settings" checked={settings.advanced} onChange={(advanced) => void updateSettings({ advanced })} />
      </label>
    </div>
  )
}

/** Settings that exist here right now. The ones set by hand only count while the picture is. */
function useShown(id: SectionId): { shown: Entry[]; hidden: Entry[] } {
  const { about, now: { settings } } = useData()
  const here = ENTRIES.filter((entry) => entry.section === id && (!entry.when || entry.when(about)) && (!entry.custom || settings.qualityMode === 'custom'))
  return { shown: here.filter((entry) => settings.advanced || !entry.advanced), hidden: here.filter((entry) => !settings.advanced && entry.advanced) }
}

const RECORDING_COUNTS: SectionId[] = ['clips', 'quality']

function Section({ id }: { id: SectionId }) {
  const { news, changed } = useData()
  const { engine, updateSettings } = useApp()
  const [resetting, setResetting] = useState(false)
  const { shown, hidden } = useShown(id)
  const { title, groups } = sectionOf(id)
  const { Aside } = LOOKS[id]
  const own = changed.filter((key) => ENTRIES.some((entry) => entry.section === id && entry.keys?.includes(key)))
  const changedHidden = hidden.filter(({ keys }) => keys?.some((key) => own.includes(key))).length
  const column = (second: boolean) =>
    groups.filter((group) => !!group.second === second).map((group) => {
      const items = shown.filter((entry) => entry.group === group.title)
      return items.length > 0 && (
        <Panel key={group.title} title={group.title}>
          {items.map((entry) => {
            const Item = ITEMS[entry.id]
            return <Item key={entry.id} />
          })}
        </Panel>
      )
    })
  return (
    <div className="set-scroll">
      <div className="set-page">
        <PageHead title={title}>
          <span className="set-news" role="status">{news}</span>
          {own.length > 0 && <Button tone="quiet" icon={<ArrowCounterClockwise />} onClick={() => setResetting(true)}>Reset section</Button>}
        </PageHead>
        {engine.recording && RECORDING_COUNTS.includes(id) && <Note>You’re recording now. Changes to length and quality count from the end of the recording.</Note>}
        <div className="set-columns">
          <div className="set-main">
            <div className="set-column">{column(false)}</div>
            <div className="set-column">{column(true)}</div>
            {hidden.length > 0 && (
              <p className="set-more">
                {hidden.length === 1 ? 'One advanced setting is hidden' : `${hidden.length} advanced settings are hidden`}
                {changedHidden > 0 && `, ${changedHidden === hidden.length ? 'and' : `and ${changedHidden} of them`} ${changedHidden === 1 ? 'was' : 'were'} changed`}.{' '}
                <button type="button" className="set-leap" onClick={() => void updateSettings({ advanced: true })}>Show {hidden.length === 1 ? 'it' : 'them'}</button>
              </p>
            )}
          </div>
          <aside className="set-aside"><Aside /></aside>
        </div>
      </div>
      {resetting && <ResetDialog title={`Reset the settings under “${title}”?`} keys={own} onClose={() => setResetting(false)} />}
    </div>
  )
}

const IDEAS = ['microphone', 'size', 'trash', 'colour']

function Results({ query, onShow }: { query: string; onShow: (id: SectionId) => void }) {
  const { about, news } = useData()
  const scroll = useRef<HTMLDivElement>(null)
  const found = search(query, about)
  const total = found.reduce((sum, { entries }) => sum + entries.length, 0)
  useEffect(() => void scroll.current?.scrollTo(0, 0), [query])
  return (
    <div className="set-scroll" ref={scroll}>
      <div className="set-page">
        <PageHead title="Search"><span className="set-news" role="status">{news ?? (total === 1 ? '1 setting' : `${total} settings`)}</span></PageHead>
        {total === 0 && (
          <Empty title={`Nothing found for “${query.trim()}”`}>Try one simple word, such as {IDEAS.slice(0, -1).join(', ')} or {IDEAS.at(-1)}.</Empty>
        )}
        <div className="set-results">
          {found.map(({ section, entries }) => (
            <section key={section} className="set-panel" aria-label={sectionOf(section).title}>
              <h2><button type="button" onClick={() => onShow(section)}>{sectionOf(section).title}</button></h2>
              <div className="group">
                {entries.map(({ id }) => {
                  const Item = ITEMS[id]
                  return <Item key={id} />
                })}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
