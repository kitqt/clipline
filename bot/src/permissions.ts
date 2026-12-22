// What the bot may do in a channel, worked out the way Discord does it:
// https://docs.discord.com/developers/topics/permissions#permission-overwrites
import { asBot } from './discord'
import type { Host } from './host'

const ADMINISTRATOR = 1n << 3n
const NEEDED = { 'View Channel': 1n << 10n, 'Send Messages': 1n << 11n, 'Attach Files': 1n << 15n }
const WITHIN_MS = 1000

interface Overwrite { id: string; allow: string; deny: string }

/** The names of the permissions that are missing. Null when Discord did not say, so that trying it out has to decide. */
export async function missingPermissions(serverId: string, channelId: string, host: Host): Promise<string[] | null> {
  const ask = (path: string) => asBot(host, path, { withinMs: WITHIN_MS })
  const [channel, member, roles] = await Promise.all([
    ask(`/channels/${channelId}`), ask(`/guilds/${serverId}/members/${host.appId}`), ask(`/guilds/${serverId}/roles`),
  ])
  if (channel.status === 403 && !channel.addressBlocked) return ['View Channel']
  if (!channel.ok || !member.ok || !roles.ok) return null

  // The role for everyone has the server's own ID.
  const own = [serverId, ...(member.body.roles as string[])]
  const base = (roles.body as unknown as { id: string; permissions: string }[])
    .filter(({ id }) => own.includes(id))
    .reduce((sum, { permissions }) => sum | BigInt(permissions), 0n)
  if (base & ADMINISTRATOR) return []

  const overwrites = (channel.body.permission_overwrites ?? []) as Overwrite[]
  const apply = (allowed: bigint, ids: string[]): bigint => {
    const matching = overwrites.filter(({ id }) => ids.includes(id))
    const sum = (key: 'allow' | 'deny'): bigint => matching.reduce((bits, entry) => bits | BigInt(entry[key]), 0n)
    return (allowed & ~sum('deny')) | sum('allow')
  }
  const allowed = [[serverId], own.slice(1), [host.appId]].reduce(apply, base)
  return Object.entries(NEEDED).filter(([, bit]) => !(allowed & bit)).map(([name]) => name)
}
