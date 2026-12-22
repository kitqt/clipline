import type { DiscordConnection, DiscordServer } from './types'

/** Where clips can be posted right now */
export const openServers = (connection: DiscordConnection | null): DiscordServer[] =>
  connection?.status === 'ok' ? connection.servers.filter(({ problem }) => !problem) : []

/** The server for automatic uploads, whether or not it works right now */
export const mainServer = (connection: DiscordConnection | null): DiscordServer | null =>
  connection?.servers.find(({ id }) => id === connection.mainId) ?? null

/** Automatic uploads can go out */
export const canPost = (connection: DiscordConnection | null): boolean =>
  connection?.status === 'ok' && mainServer(connection)?.problem === null

/** "#clips in Friends", or only "Friends" */
export const placeName = ({ name, channel }: Pick<DiscordServer, 'name' | 'channel'>): string => (channel ? `#${channel} in ${name}` : name)
