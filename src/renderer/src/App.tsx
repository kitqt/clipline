import { lazy, Suspense, useEffect, useLayoutEffect, useRef } from 'react'
import { SquaresFour, GearSix, MonitorPlay, IconContext, Stack } from '@phosphor-icons/react'
import type { PageId } from '@shared/types'
import { DeleteDialog } from '@/components/DeleteDialog'
import { MovedDialog } from '@/components/MovedDialog'
import { Tooltips } from '@/components/Tooltip'
import { needsNewYes } from '@/lib/servers'
import { useApp } from '@/lib/store'
import { CommandBar } from '@/shell/CommandBar'
import { Problem } from '@/shell/Problem'
import { StatusBar } from '@/shell/StatusBar'
import { Toasts } from '@/shell/Toasts'
import './app.css'

const HomePage = lazy(() => import('@/pages/Home/HomePage').then(({ HomePage: default_ }) => ({ default: default_ })))
const LibraryPage = lazy(() => import('@/pages/Library/LibraryPage').then(({ LibraryPage: default_ }) => ({ default: default_ })))
const ScenesPage = lazy(() => import('@/pages/Scenes/ScenesPage').then(({ ScenesPage: default_ }) => ({ default: default_ })))
const SettingsPage = lazy(() => import('@/pages/Settings/SettingsPage').then(({ SettingsPage: default_ }) => ({ default: default_ })))
const SetupPage = lazy(() => import('@/pages/Setup/SetupPage').then(({ SetupPage: default_ }) => ({ default: default_ })))

const PAGES = {
  home: { label: 'Capture', Icon: MonitorPlay, Page: HomePage },
  library: { label: 'Library', Icon: SquaresFour, Page: LibraryPage },
  scenes: { label: 'Scenes', Icon: Stack, Page: ScenesPage },
  settings: { label: 'Settings', Icon: GearSix, Page: SettingsPage },
} satisfies Record<PageId, unknown>
const ORDER: PageId[] = ['home', 'library', 'scenes', 'settings']
const ICONS = { size: 16 }

export function App() {
  const { settings, deleting } = useApp()
  useLook()
  useYesPerServer()
  return (
    <IconContext value={ICONS}>
      {settings.setupComplete ? <Shell /> : <Problem resetKey="setup"><Suspense><SetupPage /></Suspense></Problem>}
      <MovedDialog />
      {deleting && <DeleteDialog clips={deleting.clips} />}
      <Toasts />
      <Tooltips />
    </IconContext>
  )
}

/** The stylesheets read the system, theme and accent from the page itself. */
function useLook(): void {
  const { info, settings } = useApp()
  const { theme, accent } = settings
  useLayoutEffect(() => {
    const { dataset } = document.documentElement
    const light = matchMedia('(prefers-color-scheme: light)')
    const apply = (): void => {
      dataset['platform'] = info.platform
      dataset['accent'] = accent
      dataset['theme'] = theme === 'system' ? (light.matches ? 'light' : 'dark') : theme
    }
    apply()
    light.addEventListener('change', apply)
    return () => light.removeEventListener('change', apply)
  }, [info.platform, theme, accent])
}

/** Automatic uploads stop when they would go to other people than those the person agreed to. */
function useYesPerServer(): void {
  const { discord, settings, updateSettings, toast } = useApp()
  const { autoUpload, setupComplete } = settings
  const before = useRef(discord)
  useEffect(() => {
    const changed = needsNewYes(before.current, discord)
    before.current = discord
    if (!changed || !autoUpload) return
    void updateSettings({ autoUpload: false })
    // Setup asks again on the same page, and without a main server there is nothing to turn on.
    if (!setupComplete || !discord?.mainId) return
    toast({
      tone: 'warning', message: 'Automatic upload is off, because your main server changed.',
      action: { label: 'Turn on again', do: () => void updateSettings({ autoUpload: true }) },
    })
  }, [discord, autoUpload, setupComplete, updateSettings, toast])
}

/** Command or Ctrl + 1, 2, 3 and comma, as in most desktop apps; + F goes to the page's own search. */
function useKeys(visit: (page: PageId) => void): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || document.querySelector('[aria-modal]')) return
      const page = event.key === ',' ? 'settings' : ORDER[Number(event.key) - 1]
      const search = event.key.toLowerCase() === 'f' ? document.querySelector<HTMLInputElement>('main [data-search]') : null
      if (page) visit(page)
      else if (search) search.select()
      else return
      event.preventDefault()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [visit])
}

function Shell() {
  const { page, go, openClip } = useApp()
  const { Page } = PAGES[page]
  const visit = (id: PageId): void => {
    openClip(null)
    go(id)
  }
  useKeys(visit)
  return (
    <div className="shell">
      <CommandBar>
        <nav className="rail" aria-label="Main">
          {ORDER.map((id) => {
            const { label, Icon } = PAGES[id]
            return (
              <button key={id} type="button" data-tip={label} aria-label={label} aria-current={page === id ? 'page' : undefined} onClick={() => visit(id)}>
                <Icon size={18} weight={page === id ? 'fill' : 'regular'} />
                <span>{label}</span>
              </button>
            )
          })}
        </nav>
      </CommandBar>
      <main className="page" key={page}>
        <Problem resetKey={page}><Suspense><Page /></Suspense></Problem>
      </main>
      <StatusBar />
    </div>
  )
}
