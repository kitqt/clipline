import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowClockwise, ArrowSquareOut, CheckCircle, CircleNotch, Copy, DiscordLogo, Plus, WarningOctagon } from '@phosphor-icons/react'
import { APP_NAME } from '@shared/constants'
import { mainServer, openServers } from '@shared/discord'
import type { DiscordConnection } from '@shared/types'
import { call } from '@/lib/api'
import { COMMAND, signedInWords } from '@/lib/servers'
import { useApp } from '@/lib/store'
import { ServerList } from './ServerList'
import { Button, Dialog, Note } from './ui'
import { useServerSetup } from './useServerSetup'
import './DiscordCard.css'

/** Signing in with Discord and the servers that take clips, in every state. `manage` is the one in Settings. */
export function DiscordCard({ manage = false }: { manage?: boolean }) {
  const { info, discord, signIn, attempt } = useApp()
  const state = !info.discordConfigured ? 'missing' : signIn.waiting ? 'waiting' : !discord ? 'out' : discord.status === 'ok' && !discord.servers.length ? 'none' : discord.status

  // The button that was pressed may be gone, so focus moves to the card instead of getting lost.
  const card = useRef<HTMLDivElement>(null)
  const before = useRef(state)
  useEffect(() => {
    if (before.current !== state && document.activeElement === document.body) card.current?.focus()
    before.current = state
  }, [state])

  const { title, icon, text } = headingFor(state, discord, manage)
  const enter = (label: string) => <Button tone="primary" icon={<DiscordLogo weight="fill" />} onClick={signIn.start}>{label}</Button>
  return (
    <div className="discord" ref={card} tabIndex={-1}>
      <div className="discord-heading" role="status">
        {icon ?? <DiscordLogo size={20} weight="fill" />}
        <div>
          <h3>{title}</h3>
          {text}
        </div>
      </div>
      {signIn.problem && !signIn.waiting && <Note tone="bad">{signIn.problem}</Note>}
      {state === 'ok' && <Servers discord={discord!} />}
      {state === 'none' && discord?.name && <WaysOn />}
      {state !== 'missing' && (
        <div className="discord-actions">
          {state === 'waiting' && <Button onClick={signIn.cancel}>Cancel</Button>}
          {(state === 'out' || state === 'moved') && enter('Sign in with Discord')}
          {state === 'revoked' && enter('Sign in again')}
          {state === 'moved' && manage && <Button tone="quiet" onClick={() => void attempt(() => call('discord:disconnect'))}>Remove old connection</Button>}
          {(state === 'ok' || state === 'none') && <SetupButtons more={state === 'ok'} />}
          {(state === 'ok' || state === 'none' || state === 'revoked') && <SignOut />}
        </div>
      )}
    </div>
  )
}

type State = 'missing' | 'waiting' | 'out' | 'none' | DiscordConnection['status']

function headingFor(state: State, discord: DiscordConnection | null, manage: boolean): { title: string; icon?: ReactNode; text: ReactNode } {
  const signedIn = discord ? signedInWords(discord) : ''
  switch (state) {
    case 'missing':
      return { title: 'Discord isn’t set up in this copy yet', text: <p>Whoever built this copy of {APP_NAME} still has to register it with Discord. Clips are saved on this computer as usual.</p> }
    case 'waiting':
      return { title: 'Finish in your browser', icon: <CircleNotch className="discord-spin" size={20} />, text: <p>Discord has opened there. Approve the sign-in, then come back here.</p> }
    case 'out':
      return { title: 'Share clips in your Discord servers', text: <p>You need to be in a server that has the {APP_NAME} bot. You don’t need any special permission there.</p> }
    case 'revoked':
      return {
        title: 'Your Discord sign-in has run out', icon: <WarningOctagon className="discord-bad" size={20} weight="fill" />,
        text: <p>Sign in again to carry on. Clips are still saved on this computer.</p>,
      }
    case 'moved':
      return { title: 'Sharing on Discord has changed', text: <MovedWords /> }
    case 'none':
      return {
        title: signedIn,
        text: <p>{discord?.name ? `None of your servers has the ${APP_NAME} bot and a clips channel yet. As soon as one does, you can post clips there.` : 'Your servers could not be looked up yet. Check again in a moment.'}</p>,
      }
    case 'ok':
      return { title: signedIn, icon: <CheckCircle className="discord-good" size={20} weight="fill" />, text: <p>{serversText(discord!, manage)}</p> }
  }
}

function serversText(discord: DiscordConnection, manage: boolean): string {
  const { servers, mainId } = discord
  if (!openServers(discord).length) return `Clips stay on this computer until ${servers.length === 1 ? 'this server' : 'one of these servers'} takes them again.`
  if (servers.length === 1) return manage ? 'Clips you upload go to this server. Everyone in the channel can see them.' : 'Clips you share go to this server.'
  return mainId
    ? 'Automatic uploads go to your main server. When you upload a clip yourself, you can pick any of them.'
    : 'Choose your main server. Automatic uploads need one. When you upload a clip yourself, you can pick any of them.'
}

/** For everyone who connected a single channel, before there was a bot */
export const MovedWords = () => (
  <>
    <p>{APP_NAME} now posts through its own bot, so everyone in a server can share clips. Sign in once to carry on.</p>
    <p>Automatic uploads are off until you turn them on again. Clips on this computer are untouched.</p>
  </>
)

function Servers({ discord }: { discord: DiscordConnection }) {
  const { attempt } = useApp()
  const { servers, mainId } = discord
  const choose = servers.length > 1 || (!mainServer(discord) && !servers[0]!.problem)
  return (
    <ServerList
      label={choose ? 'Main server' : 'Your server'} servers={servers} value={mainId}
      onChange={choose ? (id) => void attempt(() => call('discord:setMain', id)) : undefined}
    >
      {({ id, name, channelUrl }) => (
        <>
          {choose && id === mainId && <span className="discord-main">Main server</span>}
          {channelUrl && (
            <Button tone="quiet" icon={<ArrowSquareOut />} aria-label={`Open channel in ${name}`} onClick={() => void attempt(() => call('discord:openChannel', id))}>
              Open channel
            </Button>
          )}
        </>
      )}
    </ServerList>
  )
}

/** Nobody can post before a server has the bot. Some people can add it, the others can ask. */
function WaysOn() {
  const { addBot, askAdmin } = useServerSetup()
  return (
    <div className="discord-ways">
      <section>
        <h4>If you manage a server</h4>
        <ol>
          <li>Add the bot to your server.</li>
          <li>Type <code>{COMMAND}</code> in any channel there.</li>
          <li>Choose the channel for clips.</li>
        </ol>
        <Button tone="primary" icon={<Plus weight="bold" />} onClick={addBot}>Add {APP_NAME} to a server</Button>
      </section>
      <section>
        <h4>If somebody else does</h4>
        <p>Send them a short message that explains how to add the bot. {APP_NAME} writes it for you, ready to paste.</p>
        <Button icon={<Copy />} onClick={askAdmin}>Ask an admin</Button>
      </section>
    </div>
  )
}

function SetupButtons({ more }: { more: boolean }) {
  const { addBot, check, checking } = useServerSetup()
  return (
    <>
      {more && <Button icon={<Plus />} onClick={addBot}>Add {APP_NAME} to another server</Button>}
      {/* Not disabled while it checks, because that would take the keyboard away from it. */}
      <Button icon={checking ? <CircleNotch className="discord-spin" /> : <ArrowClockwise />} aria-busy={checking} onClick={() => void (checking || check())}>Check again</Button>
    </>
  )
}

function SignOut() {
  const { attempt } = useApp()
  const [asking, setAsking] = useState(false)
  const close = (): void => setAsking(false)
  return (
    <>
      <Button tone="quiet" onClick={() => setAsking(true)}>Sign out</Button>
      {asking && (
        <Dialog
          title="Sign out of Discord?"
          onClose={close}
          actions={
            <>
              <Button data-autofocus="" onClick={close}>Stay signed in</Button>
              <Button tone="danger" onClick={() => (close(), void attempt(() => call('discord:disconnect')))}>Sign out</Button>
            </>
          }
        >
          <p>New clips will stay on this computer. Clips that are already on Discord stay there.</p>
        </Dialog>
      )}
    </>
  )
}
