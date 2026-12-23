import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ADD_BOT_URL } from '@shared/constants'
import type { Clip, DiscordConnection } from '@shared/types'
import { createCalls } from '../../src/main/calls'

const electron = vi.hoisted(() => ({ clipboard: { writeText: vi.fn() }, shell: { openExternal: vi.fn(async () => undefined) } }))
vi.mock('electron', () => ({ ...electron, dialog: {}, nativeImage: {} }))

const connection: DiscordConnection = {
  name: 'Robin', status: 'ok', connectedAt: 0, mainId: '10',
  servers: [
    { id: '10', name: 'Friends', channel: 'clips', channelUrl: 'https://discord.com/channels/10/20', problem: null },
    { id: '11', name: 'Study group', channel: null, channelUrl: 'https://example.com/', problem: null },
    { id: '12', name: 'Quiet', channel: null, channelUrl: null, problem: 'no_channel' },
  ],
}

function setUp() {
  const discord = {
    connection: vi.fn((): DiscordConnection | null => connection),
    connect: vi.fn(async () => connection), cancelConnect: vi.fn(), disconnect: vi.fn(async () => undefined),
    refresh: vi.fn(async () => connection), setMain: vi.fn(() => connection),
  }
  const uploads = { enqueue: vi.fn(), state: vi.fn(), pause: vi.fn(), cancel: vi.fn() }
  const actions = { clipOf: vi.fn(), shrinkAndUpload: vi.fn() }
  const window = { open: vi.fn(), current: vi.fn(), takePlace: vi.fn() }
  const library = { get: vi.fn((): Partial<Clip> | null => null) }
  return { discord, uploads, actions, window, library, calls: createCalls({ discord, uploads, actions, window, library } as never) }
}

let app: ReturnType<typeof setUp>
beforeEach(() => {
  vi.clearAllMocks()
  app = setUp()
})

it('takes pictures of screens and windows only where the app may look', async () => {
  const thumbnails = vi.fn(async () => ({ d1: 'data:' }))
  const take = async (screen: string, isFake = false) => {
    const engine = { status: () => ({ isFake }), captureOptions: async () => ({ displays: [], windows: [] }) }
    return createCalls({ engine, permissions: { get: () => ({ screen }) }, thumbnails, window: {}, actions: {} } as never)['engine:thumbnails']()
  }
  expect(await take('denied')).toEqual({})
  expect(await take('not_asked')).toEqual({})
  expect(await take('granted', true)).toEqual({})
  expect(thumbnails).not.toHaveBeenCalled()
  expect(await take('granted')).toEqual({ d1: 'data:' })
  expect(await take('not_needed')).toEqual({ d1: 'data:' })
})

describe('Discord', () => {
  it('comes back to the app once the browser is done', async () => {
    expect(await app.calls['discord:connect']()).toBe(connection)
    expect(app.window.open).toHaveBeenCalledOnce()
  })

  it('asks for the servers and chooses one', async () => {
    expect(await app.calls['discord:refresh']()).toBe(connection)
    expect(await app.calls['discord:setMain']('11')).toBe(connection)
    expect(app.discord.setMain).toHaveBeenCalledWith('11')
  })

  it('opens the clips channel of the server that was asked for, and never another site', async () => {
    for (const id of ['11', '12', '99']) await app.calls['discord:openChannel'](id)
    app.discord.connection.mockReturnValueOnce(null)
    await app.calls['discord:openChannel']('10')
    expect(electron.shell.openExternal).not.toHaveBeenCalled()
    await app.calls['discord:openChannel']('10')
    expect(electron.shell.openExternal).toHaveBeenCalledExactlyOnceWith('https://discord.com/channels/10/20')
  })

  it('opens the page for adding the bot', async () => {
    await app.calls['discord:addBot']()
    expect(electron.shell.openExternal).toHaveBeenCalledExactlyOnceWith(ADD_BOT_URL)
  })

  it('copies a short request with the link and the command', async () => {
    await app.calls['discord:copyRequest']()
    const [[text]] = electron.clipboard.writeText.mock.calls as [[string]]
    expect(text).toContain(ADD_BOT_URL)
    expect(text).toContain('/clipline channel')
    expect(text.split('\n').length).toBeLessThanOrEqual(3)
  })
})

describe('uploads', () => {
  it('pass on the server and the message', async () => {
    await app.calls['uploads:enqueue']('a', { serverId: '11', message: 'Hi' })
    expect(app.uploads.enqueue).toHaveBeenCalledWith('a', { serverId: '11', message: 'Hi' })
    await app.calls['uploads:shrink']('a', '11')
    expect(app.actions.shrinkAndUpload).toHaveBeenCalledWith('a', '11')
  })
})
