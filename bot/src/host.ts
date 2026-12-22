// What the bot needs from the place it runs on. Everything else in this folder uses only web standards, so moving to
// another host means writing one small file like cloudflare.ts.

export interface Host {
  /** The Discord application's public ID */
  appId: string
  /** Secret. Never put it in an answer or a log */
  botToken: string
  discordApi: string
  store: Store
  /** A stream that announces its exact length up front, which Discord expects of an upload */
  fixedLength(bytes: number): TransformStream<Uint8Array, Uint8Array>
  /** Only short event names and numbers: no tokens, names or message texts */
  log(event: string, detail?: Record<string, string | number | null>): void
}

export interface Store {
  /** What one upload needs to know, in one question. `blocked` counts everybody who is blocked there */
  server(serverId: string, personId: string): Promise<{ channelId: string | null; isBlocked: boolean; blocked: number }>
  /** Those of the given servers that have a clips channel */
  servers(serverIds: string[], personId: string): Promise<{ id: string; channelId: string; channel: string | null; isBlocked: boolean }[]>
  setChannel(serverId: string, channelId: string, name: string | null): Promise<void>
  removeChannel(serverId: string): Promise<void>
  block(serverId: string, personId: string): Promise<void>
  unblock(serverId: string, personId: string): Promise<void>
  /** Counts one upload and says how many that makes in this hour */
  countUpload(serverId: string, personId: string, hour: number): Promise<number>
  /** Small facts about the bot itself */
  fact(name: string): Promise<string | null>
  setFact(name: string, value: string): Promise<void>
}

/** A "no" with a reason the app can act on. */
export class Refusal extends Error {
  constructor(readonly status: number, readonly code: RefusalCode, readonly detail = '', readonly retryAfterMs: number | null = null) {
    super(code)
  }
}

export type RefusalCode =
  | 'signed_out' // the sign-in is missing, expired or was made for another app
  | 'not_member'
  | 'not_admitted' // still has to accept the server's rules
  | 'timed_out'
  | 'blocked' // by an admin, with /clipline block
  | 'too_many' // over the hourly limit
  | 'no_channel' // the bot is not in this server, or nobody has chosen a clips channel
  | 'channel_gone'
  | 'no_permission' // the bot may not post in the clips channel
  | 'bad_request'
  | 'too_big'
  | 'rate_limited'
  | 'rejected'
  | 'discord_down'
  | 'not_ready' // the bot itself is not set up completely
