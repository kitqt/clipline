import { useEffect, useState } from 'react'
import { DiscordLogo } from '@phosphor-icons/react'
import { useApp } from '@/lib/store'
import { MovedWords } from './DiscordCard'
import { Button, Dialog } from './ui'

const SHOWN_KEY = 'discord.moved'

/** Tells people who connected a channel before there was a bot what changed. Once: after that, Settings says it. */
export function MovedDialog() {
  const { discord, settings, openSignIn } = useApp()
  const [open, setOpen] = useState(() => settings.setupComplete && discord?.status === 'moved' && !localStorage.getItem(SHOWN_KEY))
  useEffect(() => {
    if (open) localStorage.setItem(SHOWN_KEY, 'yes')
  }, [open])
  if (!open) return null
  const close = (): void => setOpen(false)
  return (
    <Dialog
      title="Sharing on Discord has changed"
      onClose={close}
      actions={
        <>
          <Button onClick={close}>Later</Button>
          <Button tone="primary" data-autofocus="" icon={<DiscordLogo weight="fill" />} onClick={() => (close(), openSignIn())}>Sign in with Discord</Button>
        </>
      }
    >
      <MovedWords />
    </Dialog>
  )
}
