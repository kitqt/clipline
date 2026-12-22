import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createLog } from '../../src/main/system/log'

let dir: string
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'clipline-log-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const read = (name = 'app.log') => readFileSync(join(dir, name), 'utf8')

describe('log', () => {
  it('writes one line per message, with errors readable', () => {
    const log = createLog({ dir })
    log('engine', 'started', { encoder: 'x264', code: 'ENOENT' })
    log('engine', 'stopped', new Error('it broke'))
    expect(read()).toMatch(/^\S+Z \[engine\] started \{ encoder: 'x264', code: 'ENOENT' \}\n/)
    expect(read()).toContain('Error: it broke')
  })

  const token = 'aB3_-xYz'.repeat(9)
  it.each<[string, unknown]>([
    ['address', `POST https://discord.com/api/v10/webhooks/123456789/${token}?wait=true failed`],
    ['encoded address', `next=https%3A%2F%2Fdiscord.com%2Fapi%2Fwebhooks%2F123456789%2F${token}`],
    ['short token in an address', 'https://discordapp.com/api/webhooks/1/SHORTSECRET'],
    ['object', { access_token: 'SHORTSECRET', nested: { refreshToken: 'SHORTSECRET', id: 5 } }],
    ['json', '{"access_token":"SHORTSECRET","token": "SHORTSECRET"}'],
    ['form', 'code=SHORTSECRET&code_verifier=SHORTSECRET&client_secret=SHORTSECRET'],
    ['redirect', 'GET /discord/callback?code=SHORTSECRET&state=1'],
    ['header', 'Authorization: Bearer SHORTSECRET'],
    ['bare', token],
    ['error', new Error(`could not reach https://discord.com/api/webhooks/1/${token}`)],
  ])('hides secrets: %s', (_name, detail) => {
    const log = createLog({ dir })
    log('discord', 'detail', detail)
    log('discord', String(detail))
    expect(read()).toContain('[hidden]')
    expect(read()).not.toMatch(/SHORTSECRET|aB3_-xYz/)
  })

  // Access and refresh tokens of Discord have about 30 characters. Those of bots have three parts with dots in between.
  it.each(['Zx9KqLw3TbVn5RyUe7HsPd2GmCj8Fa', 'Zx9KqLw3TbVn.5RyUe7.HsPd2GmCj8Fa-4_Qe1'])('hides a sign-in: %s', (secret) => {
    const log = createLog({ dir })
    for (const text of [
      `the refresh token ${secret} was refused`, `Bearer ${secret}`, `refresh_token: '${secret}'`, `token=${secret}&client_id=5`, `"accessToken":"${secret}"`,
      `tokens: [ '${secret}' ]`, `Token "${secret}"`,
    ]) log('discord', text, { token: secret, tokens: [secret], headers: { Authorization: `Bearer ${secret}` } })
    const written = read()
    expect(written.split('\n')).toHaveLength(8)
    for (const part of secret.split('.')) expect(written).not.toContain(part)
    expect(written).toContain('was refused')
  })

  it('keeps useful codes', () => {
    createLog({ dir })('engine', 'process ended, code=3221225477', { code: 'ERR_SOCKET_CONNECTION_TIMEOUT' })
    expect(read()).toContain('code=3221225477')
    expect(read()).toContain('ERR_SOCKET_CONNECTION_TIMEOUT')
  })

  it('starts a new file at about 1 MB and keeps one old copy', () => {
    writeFileSync(join(dir, 'app.old.log'), 'ancient')
    writeFileSync(join(dir, 'app.log'), 'x'.repeat(1024 * 1024 - 10))
    const log = createLog({ dir })
    log('app', 'after the limit')
    log('app', 'next')
    expect(read().split('\n')).toHaveLength(3)
    expect(statSync(join(dir, 'app.old.log')).size).toBe(1024 * 1024 - 10)
  })

  it('never throws, and carries on when the folder comes back', () => {
    const blocked = join(dir, 'blocked')
    writeFileSync(blocked, 'a file, not a folder')
    const log = createLog({ dir: blocked })
    expect(() => log('app', 'lost')).not.toThrow()
    const nasty = { get trap() { throw new Error('no') }, toString() { throw new Error('no') } }
    expect(() => log('app', 'nasty', nasty)).not.toThrow()
    rmSync(blocked)
    log('app', 'back')
    expect(existsSync(join(blocked, 'app.log'))).toBe(true)
  })
})
