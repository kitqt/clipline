// What there is to say about somebody's Discord servers, and where a clip goes. Nothing is drawn here.
import { mainServer, openServers } from '@shared/discord'
import type { Clip, DiscordConnection, DiscordServer, Toast } from '@shared/types'

/** What an admin types in Discord. Its space keeps the two words on one line */
export const COMMAND = '/clipline\u00a0channel'

/** Why a server takes no clips. Without a name, the words stand right next to it */
export function problemWords(problem: NonNullable<DiscordServer['problem']>, name?: string): string {
  return problem === 'no_channel'
    ? `Clips can’t be posted ${name ? `in ${name}` : 'there'} right now. Somebody who manages the server has to type ${COMMAND} again.`
    : `${name ?? 'This server'} doesn’t let you post clips right now.`
}

/** Why new clips cannot be posted by themselves, in a few words for small places and in full. Null when they can */
export function noAutomatic(discord: DiscordConnection | null): { short: string; full: string } | null {
  const because = (short: string, why: string) => ({ short, full: `${why} Until then, clips stay on this computer.` })
  if (!discord) return because('Share on Discord', 'Sign in with Discord first.')
  if (discord.status !== 'ok') return because('Sign in to Discord', 'Sign in with Discord again first.')
  const { name, servers } = discord
  if (!servers.length) return because('No server yet', name ? 'One of your servers needs the Clipline bot first.' : 'Your servers have to be looked up first.')
  const main = mainServer(discord) ?? (servers.length === 1 ? servers[0]! : null)
  if (main) return main.problem && { short: 'Can’t post clips', full: problemWords(main.problem, main.name) }
  return openServers(discord).length ? because('Choose a main server', 'Choose a main server first.') : because('Can’t post clips', 'None of your servers takes clips right now.')
}

/** The name is empty while Discord could not be asked for it */
export const signedInWords = ({ name }: DiscordConnection): string => (name ? `Signed in as ${name}` : 'Signed in to Discord')

/** A yes to automatic uploads is about one person and one server. After a change of either, it has to be given again */
export function needsNewYes(before: DiscordConnection | null, after: DiscordConnection | null): boolean {
  const someoneElse = !!before && !!after && before.connectedAt !== after.connectedAt
  return someoneElse || (before?.mainId ?? null) !== (after?.mainId ?? null)
}

/** What to say after asking again which servers have the bot. Null when the page itself says it */
export function checkedWords(before: DiscordConnection | null, after: DiscordConnection | null): Toast | null {
  if (after?.status !== 'ok') return null
  if (JSON.stringify([before?.name, before?.servers]) !== JSON.stringify([after.name, after.servers])) return { tone: 'success', message: 'Your list of servers is up to date.' }
  const message =
    !after.servers.length ? 'Still no server with the Clipline bot and a clips channel.'
    : after.servers.some(({ problem }) => problem) ? 'Nothing has changed yet.'
    : 'Nothing has changed. You can post clips as before.'
  return { tone: 'info', message }
}

/** The server a clip goes to without asking: where it was meant to go before, or the only one that takes clips */
export function sureServer({ upload: { state, server } }: Clip, discord: DiscordConnection | null): string | null {
  const open = openServers(discord)
  if (server && state === 'failed') return server.id
  if (server && (state === 'queued' || state === 'too_big')) return open.some(({ id }) => id === server.id) ? server.id : null
  return open.length === 1 ? open[0]!.id : null
}

/** What is chosen already when somebody is asked for a server */
export function likelyServer(discord: DiscordConnection | null): string | null {
  const open = openServers(discord)
  return (open.length === 1 ? open[0] : open.find(({ id }) => id === discord?.mainId))?.id ?? null
}
