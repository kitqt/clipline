import { describe, expect, it } from 'vitest'
import { defaultTitle, fileNameFor, kindFromName, momentInName, safeName } from '../../src/main/library/names'

const when = new Date(2026, 11, 2, 4, 5, 6).getTime()
const name = (template: string, app: string | null = null): string => fileNameFor(template, { kind: 'clip', when, app })

it('titles say what and when', () => {
  expect(defaultTitle({ kind: 'recording', when, app: null })).toBe('Recording 2 Dec, 04:05')
  expect(defaultTitle({ kind: 'recording', when, app: 'Counter-Strike 2' })).toBe('Counter-Strike 2, 2 Dec 04:05')
  expect(defaultTitle({ kind: 'clip', when, app: 'x'.repeat(500) }).length).toBeLessThan(100)
})

describe('file names from the setting', () => {
  it('fills in the tokens', () => {
    expect(name('{type} {date} {time}')).toBe('Clip 2026-12-02 04-05-06')
    expect(name('{app} - {date} at {time}', 'Hades II')).toBe('Hades II - 2026-12-02 at 04-05-06')
    expect(name('{app} {time}', 'What {date} is')).toBe('What {date} is 04-05-06')
  })

  it.each([
    ['{app} {date} {time}', '2026-12-02 04-05-06'],
    ['{type} - {app} - {time}', 'Clip - 04-05-06'],
    ['{time}_{app}', '04-05-06'],
    ['{type} ({app}) {time}', 'Clip 04-05-06'],
    ['[{app}] {time}', '04-05-06'],
    ['{app}', 'Clip 2026-12-02 04-05-06'],
  ])('leaves no gap without an app: %s', (template, expected) => {
    expect(name(template)).toBe(expected)
  })

  it('shortens long names without exceeding what the disk allows', () => {
    expect(name('{time} {app}', 'x'.repeat(300))).toHaveLength(69)
    expect(Buffer.byteLength(name(`{time} ${'漢'.repeat(100)}`))).toBeLessThanOrEqual(180)
    expect(fileNameFor('{type} {date} {time}', { kind: 'clip', when, app: null }, 15)).toBe('Clip 2026-12-02')
  })
})

describe('safe names', () => {
  it.each([
    ['Half-Life: Alyx', 'Half-Life Alyx'],
    ['AC/DC \\ "Live" <1>|2?*', 'AC DC Live 1 2'],
    ['..hidden. . ', 'hidden'],
    ['line\nbreak\u0000', 'line break'],
    ['CON', '_CON'],
    ['nul.backup', '_nul.backup'],
    ['Com1 .x', '_Com1 .x'],
    ['Console', 'Console'],
    ['e\u0301pico 🎮', 'épico 🎮'],
    ['half \ud83c pair', 'half pair'],
    ['???', ''],
  ])('%j becomes %j', (text, expected) => {
    expect(safeName(text)).toBe(expected)
  })

  it('never cuts a character in half', () => {
    expect(safeName('🎮'.repeat(30), 5)).toBe('🎮🎮')
  })
})

it('reads the moment from names the engine gives', () => {
  expect(momentInName('Recording 2026-12-02 04-05-06 (2).mkv')).toBe(when)
  expect(momentInName('holiday.mp4')).toBeNull()
})

it.each([
  ['Clip 2026-12-02 04-05-06.mp4', 'clip'],
  ['Clip 2026-12-02 04-05-06 (2).mp4', 'clip'],
  ['Recording 2026-12-02 04-05-06.mkv', 'recording'],
  ['Hades Recording 04-05-06.mkv', 'recording'],
  ['Screenshot 2026-12-02 04-05-06.png', 'screenshot'],
  ['Clip 2026-12-02 04-05-06 (trim 2).mp4', 'trim'],
  ['Recording 2026-12-02 04-05-06 (edited) (2).mp4', 'trim'],
  ['Clippy.mp4', 'import'],
  ['My recording of grandma.mp4', 'import'],
  ['2026-12-02 04-05-06.mkv', 'import'],
])('%s was a %s', (file, kind) => {
  expect(kindFromName(file)).toBe(kind)
})
