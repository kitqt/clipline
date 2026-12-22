import type { ReactNode } from 'react'
import { ArrowUpRight, CaretDown, CaretRight, Clock, DiscordLogo, GearSix, HardDrives, Keyboard, Monitor, VideoCamera } from '@phosphor-icons/react'
import { mainServer, placeName } from '@shared/discord'
import type { QualityMode, Scene } from '@shared/types'
import { useMenu, type MenuEntry } from '@/components/Menu'
import { Button, IconButton, KeyCaps, Switch } from '@/components/ui'
import { call } from '@/lib/api'
import { lengthInWords } from '@/lib/format'
import { useQuality, useStorage } from '@/lib/live'
import { noAutomatic, signedInWords } from '@/lib/servers'
import { useApp } from '@/lib/store'
import { lengthChoices, lengthHint, postingOf, sizeWords, storageWords } from './home'

export function Facts({ scene }: { scene?: Scene }) {
  const { settings, go } = useApp()
  const source = scene?.layers.filter(l => l.visible).map(l => l.name).reverse().join(', ')
  return (
    <section className="home-panel capture-settings" aria-label="Capture settings">
      <header className="home-panel-head">
        <h2>Capture settings</h2>
        <IconButton label="Open clip settings" icon={<GearSix />} onClick={() => go('settings', 'clips')} />
      </header>
      <Fact name="Source" icon={<Monitor />} value={source || 'Choose source'} onOpen={() => go('scenes')} />
      <Length />
      <Quality />
      <div className="home-fact">
        <Keyboard />
        <h3>Save shortcut</h3>
        <button className="btn home-value" data-tone="quiet" onClick={() => go('settings', 'shortcuts')} aria-label="Change shortcuts">
          {settings.hotkeys.saveClip ? <KeyCaps accelerator={settings.hotkeys.saveClip}/> : 'Set shortcut'}
          <CaretRight weight="bold" />
        </button>
      </div>
    </section>
  )
}

/** `tone` colours the hint, `alarm` the value itself. */
function Fact({ name, icon, hint, tone, value, alarm, ...way }: { name: string; hint?: ReactNode; tone?: 'warn'; value: string; alarm?: boolean } & { icon: ReactNode } & ({ menu: () => MenuEntry[] } | { onOpen: () => void })) {
  return (
    <div className="home-fact">
      {icon}
      <div>
        <h3>{name}</h3>
        {hint && <p data-tone={tone}>{hint}</p>}
      </div>
      {'menu' in way ? <Pick name={name} value={value} items={way.menu} /> : (
        <button type="button" className="btn home-value" data-tone="quiet" data-warn={alarm || undefined} aria-label={`${name}: ${value}. Open`} data-tip={value} onClick={way.onOpen}>
          <span>{value}</span>
          <CaretRight weight="bold" />
        </button>
      )}
    </div>
  )
}

function Pick({ name, value, items }: { name: string; value: string; items: () => MenuEntry[] }) {
  const { open, menu, isOpen } = useMenu(name, items, 'end')
  return (
    <>
      <button type="button" className="btn home-value" data-tone="quiet" aria-label={`${name}: ${value}. Change`} aria-haspopup="menu" aria-expanded={isOpen} onClick={open}>
        {value}
        <CaretDown weight="bold" />
      </button>
      {menu}
    </>
  )
}

function Length() {
  const { settings, updateSettings, go } = useApp()
  const { clipLengthSec } = settings
  return (
    <Fact
      name="Clip length" icon={<Clock />} value={lengthInWords(clipLengthSec * 1000)}
      menu={() => [
        ...lengthChoices(clipLengthSec).map((seconds) => ({
          label: lengthInWords(seconds * 1000), hint: lengthHint(settings, seconds), checked: seconds === clipLengthSec,
          onSelect: () => void updateSettings({ clipLengthSec: seconds }),
        })),
        'line',
        { label: 'Another length…', onSelect: () => go('settings', 'clips') },
      ]}
    />
  )
}

const MODES: Record<QualityMode, string> = { fit: 'Fits Discord', high: 'Best picture', custom: 'My own settings' }

function Quality() {
  const { settings, updateSettings, discord, go } = useApp()
  const { clip } = useQuality()
  const { fits, text } = sizeWords(settings)
  const modes: QualityMode[] = settings.advanced || settings.qualityMode === 'custom' ? ['fit', 'high', 'custom'] : ['fit', 'high']
  return (
    <Fact
      name="Quality" icon={<VideoCamera />} hint={!fits && discord ? text : undefined} tone={!fits && discord ? 'warn' : undefined} value={`${clip.height}p · ${clip.fps} fps`}
      menu={() => [
        ...modes.map((qualityMode) => ({
          label: MODES[qualityMode], hint: sizeWords(settings, qualityMode).size, checked: qualityMode === settings.qualityMode,
          onSelect: () => void updateSettings({ qualityMode }),
        })),
        'line',
        { label: 'More choices…', onSelect: () => go('settings', 'quality') },
      ]}
    />
  )
}

/** Where clips go is always visible before the person opts into automatic posting. */
export function Destination() {
  const { settings, updateSettings, go, discord, openSignIn, uploads, attempt, info } = useApp()
  const storage = useStorage()
  const posting = postingOf(discord, settings, uploads)
  const local = !discord
  const main = mainServer(discord)
  const free = storage && storageWords(storage, settings.storageLimitGb).free
  const configure = (): void => go('settings', 'discord')
  const title = local ? 'Saved locally' : noAutomatic(discord)?.short ?? (posting === 'paused' ? 'Paused for this session' : 'Auto-upload clips')
  const place = local ? free ?? 'Checking storage…' : posting === 'broken' ? 'Clips stay local' : main ? placeName(main) : signedInWords(discord)
  return (
    <section className="home-panel destination">
      <header className="home-panel-head">
        {local ? <HardDrives size={20} /> : <DiscordLogo weight="fill" size={22} className="discord-color" />}
        <h2>{local ? 'Local storage' : 'Discord'}</h2>
        <IconButton icon={<ArrowUpRight />} label={local ? 'Manage storage' : 'Discord settings'} onClick={local ? () => go('settings', 'storage') : configure} />
      </header>
      <div className="destination-line">
        <div>
          <h3>{title}</h3>
          <p title={place}>{place}</p>
        </div>
        {posting === 'none' || posting === 'broken' ? (info.discordConfigured && <Button icon={<DiscordLogo weight="fill" />} onClick={openSignIn}>{discord?.status === 'revoked' ? 'Sign in again' : 'Sign in with Discord'}</Button>) :
          posting === 'blocked' ? <Button onClick={configure}>Open settings</Button> :
          posting === 'paused' ? <Button onClick={() => void attempt(() => call('uploads:pause', false))}>Resume</Button> :
          <Switch label="Auto-upload clips" checked={posting === 'on'} onChange={(autoUpload) => void updateSettings({ autoUpload })} />}
      </div>
    </section>
  )
}
