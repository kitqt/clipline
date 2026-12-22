import { useCallback, useState } from 'react'
import { call } from '@/lib/api'
import { checkedWords, COMMAND } from '@/lib/servers'
import { useApp } from '@/lib/store'

/** Getting a server ready for clips. Each step says what came of it. */
export function useServerSetup() {
  const { attempt, toast, discord } = useApp()
  const [checking, setChecking] = useState(false)
  /** Asks again which servers have the bot */
  const check = useCallback(async (): Promise<void> => {
    setChecking(true)
    await attempt(async () => {
      const news = checkedWords(discord, await call('discord:refresh'))
      if (news) toast(news)
    })
    setChecking(false)
  }, [attempt, toast, discord])
  return {
    checking,
    check,
    addBot: () => void attempt(async () => {
      await call('discord:addBot')
      toast({ tone: 'info', message: `Discord has opened in your browser. After adding Clipline, type ${COMMAND} in that server.` })
    }),
    askAdmin: () => void attempt(async () => {
      await call('discord:copyRequest')
      toast({ tone: 'success', message: 'Message copied. Paste it into a chat with somebody who manages the server.' })
    }),
  }
}
