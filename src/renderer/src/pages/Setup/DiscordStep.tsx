import { CloudArrowUp, HandPointing } from '@phosphor-icons/react'
import { mainServer, openServers, placeName } from '@shared/discord'
import { DiscordCard } from '@/components/DiscordCard'
import { noAutomatic } from '@/lib/servers'
import { useApp } from '@/lib/store'
import { Options } from './Options'
import { Step, Three, type StepNav } from './Step'

export function DiscordStep({ nav }: { nav: StepNav }) {
  const { info, discord, settings, updateSettings } = useApp()
  const connected = openServers(discord).length > 0
  const main = mainServer(discord)
  const off = noAutomatic(discord)

  if (!info.discordConfigured) {
    return (
      <Step nav={nav} title="Sharing on Discord comes later" intro={<p>This version of {info.name} can’t post to Discord by itself yet. There is nothing to do here now.</p>}>
        <section className="setup-panel setup-panel-tall">
          <h2>Until then</h2>
          <p>Every clip is saved on this computer. Drag it from {info.name} into any Discord chat, or copy it and paste it there. Once a version can post by itself, you will find that in Settings under Discord.</p>
        </section>
      </Step>
    )
  }
  const card = <section key="card" className="setup-panel"><DiscordCard /></section>
  const which = connected && (
    <Options<'chosen' | 'all'>
      key="which" label="Which clips go to Discord?" value={settings.autoUpload && !off ? 'all' : 'chosen'} onChange={(value) => void updateSettings({ autoUpload: value === 'all' })}
      options={[
        { value: 'chosen', Sign: HandPointing, title: 'Only the ones I choose', hint: 'Every clip in your library has an upload button.' },
        {
          value: 'all', Sign: CloudArrowUp, title: 'Every new clip, by itself', disabled: !!off,
          hint: off?.full ?? 'Each clip is posted right after you save it. You can pause this any time, at the top of the window.',
        },
      ]}
    />
  )
  return (
    <Step
      nav={nav} title={connected ? 'Which clips go to Discord?' : 'Share clips on Discord'}
      intro={
        connected ? (
          <p>A clip shows everything that was on your screen, messages and all. Once it’s in {main && !off ? placeName(main) : 'a server’s clips channel'}, everyone there can see it.</p>
        ) : (
          <p>This is optional. Every clip is saved on this computer either way, and you can sign in with Discord any time in Settings.</p>
        )
      }
      next={connected ? {} : { label: 'Not now', secondary: true }}
    >
      {/* With several servers, the first question is which one. */}
      {discord && discord.servers.length > 1 ? [card, which] : [which, card]}
      {!discord && (
        <Three>
          {[
            { title: 'Nothing is posted yet', text: 'After signing in, you decide whether clips go there automatically.' },
            { title: 'Only what it needs', text: `${info.name} learns your name and which servers you are in. It can’t see your messages or friends.` },
            { title: 'Easy to undo', text: 'Sign out or choose another server any time in Settings.' },
          ]}
        </Three>
      )}
    </Step>
  )
}
