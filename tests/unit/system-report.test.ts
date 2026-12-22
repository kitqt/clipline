import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, hostname, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defaultSettings } from '@shared/defaults'
import { createReport } from '../../src/main/system/report'

let logDir: string
beforeEach(() => void (logDir = mkdtempSync(join(tmpdir(), 'clipline-report-'))))
afterEach(() => rmSync(logDir, { recursive: true, force: true }))
const report = (parts: Record<string, unknown> = {}): string => createReport({ logDir, collect: () => parts })()

describe('report', () => {
  it('can be read from top to bottom', () => {
    writeFileSync(join(logDir, 'app.log'), 'first line\nlast line\n')
    const text = report({
      app: { version: '1.2.3', packaged: true },
      settings: defaultSettings('win32', join(homedir(), 'Videos', 'Clipline')),
      engine: { state: 'ready', error: null, warnings: [], output: { width: 1920 } },
    })
    expect(text).toMatch(/^Clipline report, \d{4}-/)
    for (const line of ['== app ==', 'version: 1.2.3', 'video.height: 1080', 'hotkeys.addMarker: null', 'error: null', 'warnings: (nothing)', 'output.width: 1920']) {
      expect(text.split('\n')).toContain(line)
    }
    expect(text).toContain(`saveFolder: ${join('~', 'Videos', 'Clipline')}`)
    expect(text.trimEnd().endsWith('== log ==\nfirst line\nlast line')).toBe(true)
  })

  it('leaves out what people typed or named, wherever it is', () => {
    const text = report({
      settings: { uploadMessage: 'Look at Sandra' },
      discord: {
        connected: true, label: 'Secret friends', channelUrl: 'https://discord.com/channels/1/2', webhook: { id: '5' }, accessToken: 'abc',
        name: 'Sandra', mainId: '7', servers: [{ id: '7', name: 'Secret friends', channel: 'secret clips', problem: null }],
      },
      clip: { upload: { state: 'failed', error: 'no_channel', server: { id: '7', name: 'Secret friends' } } },
    })
    expect(text).toContain('connected: true')
    expect(text).toContain('label: (left out)')
    expect(text).toContain('servers: (left out)')
    expect(text).toContain('upload.error: no_channel')
    expect(text).not.toMatch(/Sandra|friends|channels|secret clips|abc|: [57]/)
  })

  const token = 'aB3_-xYz'.repeat(9)
  it.each([
    ['a webhook address', `https://discord.com/api/webhooks/123456789012345678/${token}`, /aB3_|123456789012345678/],
    ['a token', 'access_token=SHORTSECRET', /SHORTSECRET/],
    ['an e-mail address', 'sent by jane.doe+clips@mail.example.co.uk', /jane|example/],
    ['a channel', 'opened https://discord.com/channels/123456789012345678/223456789012345678', /\d{17}/],
    ['an invitation', 'https://discord.gg/abcDEF', /abcDEF/],
    ['the number of a server', "guild '123456789012345678'", /\d{17}/],
    ['the own home folder', `saved ${join(homedir(), 'Movies', 'a.mp4')}`, new RegExp(userInfo().username)],
    ['the home of somebody else', 'EBUSY: C:\\Users\\Jane Doe\\Videos\\a.mp4, C:\\\\Users\\\\JANEDO~1\\\\AppData', /jane|doe/i],
    ['the home of somebody else on a Mac', "open '/Users/jane/Movies/a.mp4'", /jane/],
    ['the user name', `owner ${userInfo().username.toUpperCase()} may not write`, new RegExp(userInfo().username, 'i')],
    ['the name of the computer', `on ${hostname()}`, new RegExp(hostname().split('.')[0]!, 'i')],
  ])('hides %s, in the log and everywhere else', (_name, line, secret) => {
    writeFileSync(join(logDir, 'app.log'), `${line}\nstill here\n`)
    const text = report({ engine: { error: line } })
    expect(text).not.toMatch(secret)
    expect(text).toContain('still here')
  })

  it('keeps the end of a long log, and goes back to the older file when the new one is short', () => {
    writeFileSync(join(logDir, 'app.old.log'), Array.from({ length: 1000 }, (_, i) => `old ${i}`).join('\n'))
    writeFileSync(join(logDir, 'app.log'), 'new 0\nnew 1\n')
    const log = report().split('== log ==\n')[1]!.trimEnd().split('\n')
    expect(log).toHaveLength(400)
    expect(log.slice(-3)).toEqual(['old 999', 'new 0', 'new 1'])
  })

  it('still gives the log when the rest cannot be collected, and says when there is no log', () => {
    const broken = createReport({ logDir, collect: () => { throw new Error('engine is gone') } })()
    expect(broken).toContain('could not collect everything: Error: engine is gone')
    expect(broken).toContain('== log ==\n(nothing)')
  })
})
