// Runs the real bot service from bot/src on 127.0.0.1, with a database in memory, against a stand-in for Discord:
//
//   const discord = await startFakeDiscord()
//   const bot = await startBotService(discord)
//   await fetch(`${bot.url}/`)
//   await bot.close()
import { once } from 'node:events'
import { readdirSync, readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { handle } from '../../bot/src/handler'
import type { Host, Store } from '../../bot/src/host'
import { createStore, type Database } from '../../bot/src/store'
import type { FakeDiscord } from './fakeDiscord'

const MIGRATIONS = resolve(import.meta.dirname, '../../bot/migrations')

export interface BotService {
  url: string
  store: Store
  /** Everything it logged, as text */
  logged: string[]
  close(): Promise<void>
}

export async function startBotService(discord: Pick<FakeDiscord, 'apiBase' | 'bot'>, change: Partial<Host> = {}): Promise<BotService> {
  const database = new DatabaseSync(':memory:')
  for (const file of readdirSync(MIGRATIONS).sort()) database.exec(readFileSync(join(MIGRATIONS, file), 'utf8'))
  const store = createStore(like(database))
  const logged: string[] = []
  const host: Host = {
    appId: discord.bot.appId, botToken: discord.bot.token, discordApi: discord.apiBase, store, fixedLength,
    log: (event, detail) => void logged.push(JSON.stringify({ event, ...detail })),
    ...change,
  }

  const server = createServer((request, response) => void serve(request, response).catch(() => response.destroy()))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  async function serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
    const answer = await handle(
      new Request(url + request.url, {
        method: request.method, headers: request.headers as Record<string, string>,
        ...(hasBody ? { body: Readable.toWeb(request), duplex: 'half' } : {}),
      } as RequestInit),
      host,
    )
    response.writeHead(answer.status, Object.fromEntries(answer.headers))
    if (answer.body) await pipeline(Readable.fromWeb(answer.body as Parameters<typeof Readable.fromWeb>[0]), response)
    else response.end()
  }

  return {
    url, store, logged,
    close: async () => {
      const closed = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await closed
      database.close()
    },
  }
}

/** Cloudflare's database speaks the same SQL and answers with promises. */
function like(database: DatabaseSync): Database {
  return {
    prepare: (sql) => {
      const statement = (values: SQLInputValue[]): ReturnType<Database['prepare']> => ({
        bind: (...next) => statement(next as SQLInputValue[]),
        first: async <T>() => (database.prepare(sql).get(...values) as T | undefined) ?? null,
        all: async <T>() => ({ results: database.prepare(sql).all(...values) as T[] }),
        run: async () => database.prepare(sql).run(...values),
      })
      return statement([])
    },
  }
}

/** Like Cloudflare's FixedLengthStream: more or fewer bytes than announced is an error. */
function fixedLength(bytes: number): TransformStream<Uint8Array, Uint8Array> {
  let left = bytes
  return new TransformStream({
    transform(chunk, controller) {
      left -= chunk.byteLength
      if (left < 0) throw new TypeError('More bytes than announced')
      controller.enqueue(chunk)
    },
    flush() {
      if (left > 0) throw new TypeError('Fewer bytes than announced')
    },
  })
}
