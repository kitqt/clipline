import type { Store } from './host'

/** The part of Cloudflare's D1 database that is used here. */
export interface Database {
  prepare(sql: string): Statement
}
interface Statement {
  bind(...values: unknown[]): Statement
  first<T>(): Promise<T | null>
  all<T>(): Promise<{ results: T[] }>
  run(): Promise<unknown>
}

export function createStore(database: Database): Store {
  const ask = (sql: string, ...values: unknown[]): Statement => database.prepare(sql).bind(...values)
  return {
    async server(serverId, personId) {
      const row = await ask(
        `SELECT (SELECT channel_id FROM servers WHERE server_id = ?1) AS channel_id,
                EXISTS (SELECT 1 FROM blocked WHERE server_id = ?1 AND person_id = ?2) AS is_blocked,
                (SELECT count(*) FROM blocked WHERE server_id = ?1) AS blocked`,
        serverId, personId,
      ).first<{ channel_id: string | null; is_blocked: number; blocked: number }>()
      return { channelId: row?.channel_id ?? null, isBlocked: row?.is_blocked === 1, blocked: row?.blocked ?? 0 }
    },
    async servers(serverIds, personId) {
      // One JSON value, because the number of values in a question is limited.
      const { results } = await ask(
        `SELECT server_id, channel_id, channel_name, EXISTS (SELECT 1 FROM blocked b WHERE b.server_id = s.server_id AND b.person_id = ?2) AS is_blocked
         FROM servers s WHERE server_id IN (SELECT value FROM json_each(?1))`,
        JSON.stringify(serverIds), personId,
      ).all<{ server_id: string; channel_id: string; channel_name: string | null; is_blocked: number }>()
      return results.map((row) => ({ id: row.server_id, channelId: row.channel_id, channel: row.channel_name, isBlocked: row.is_blocked === 1 }))
    },
    async setChannel(serverId, channelId, name) {
      await ask(
        `INSERT INTO servers (server_id, channel_id, channel_name) VALUES (?, ?, ?)
         ON CONFLICT (server_id) DO UPDATE SET channel_id = excluded.channel_id, channel_name = excluded.channel_name`,
        serverId, channelId, name,
      ).run()
    },
    async removeChannel(serverId) {
      await ask('DELETE FROM servers WHERE server_id = ?', serverId).run()
    },
    async block(serverId, personId) {
      await ask('INSERT INTO blocked (server_id, person_id) VALUES (?, ?) ON CONFLICT DO NOTHING', serverId, personId).run()
    },
    async unblock(serverId, personId) {
      await ask('DELETE FROM blocked WHERE server_id = ? AND person_id = ?', serverId, personId).run()
    },
    async countUpload(serverId, personId, hour) {
      const row = await ask(
        `INSERT INTO uploads (server_id, person_id, hour, count) VALUES (?, ?, ?, 1)
         ON CONFLICT (server_id, person_id, hour) DO UPDATE SET count = count + 1 RETURNING count`,
        serverId, personId, hour,
      ).first<{ count: number }>()
      if (row?.count === 1) await ask('DELETE FROM uploads WHERE hour < ?', hour).run()
      return row?.count ?? 1
    },
    async fact(name) {
      return (await ask('SELECT value FROM facts WHERE name = ?', name).first<{ value: string }>())?.value ?? null
    },
    async setFact(name, value) {
      await ask('INSERT INTO facts (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value', name, value).run()
    },
  }
}
