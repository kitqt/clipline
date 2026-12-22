// Runs the bot service on Cloudflare Workers. DISCORD_BOT_TOKEN is a secret that is set in Cloudflare's dashboard only.
import { handle } from './handler'
import { createStore, type Database } from './store'

interface Env {
  DB: Database
  DISCORD_APP_ID: string
  DISCORD_BOT_TOKEN?: string
  /** Only for trying the bot out against a stand-in for Discord */
  DISCORD_API?: string
}

declare const FixedLengthStream: new (bytes: number) => TransformStream<Uint8Array, Uint8Array>

export default {
  fetch: (request: Request, env: Env): Promise<Response> =>
    handle(request, {
      appId: env.DISCORD_APP_ID,
      botToken: env.DISCORD_BOT_TOKEN ?? '',
      discordApi: env.DISCORD_API ?? 'https://discord.com/api/v10',
      store: createStore(env.DB),
      fixedLength: (bytes) => new FixedLengthStream(bytes),
      log: (event, detail) => console.log(JSON.stringify({ event, ...detail })),
    }),
}
