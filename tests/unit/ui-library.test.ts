import { describe, expect, it } from 'vitest'
import { DISCORD_LIMIT_BYTES, MIB } from '@shared/constants'
import type { Clip, ClipUpload, Collection, DiscordConnection, DiscordServer } from '@shared/types'
import { discordStatus, type DiscordContext } from '@/lib/discordStatus'
import { lengthInWords, overLimitSentence, placeNames, timeWithTenths, whenInSentence } from '@/lib/words'
import { sortDropped } from '@/pages/Library/dropped'
import { columnsFor, layOut, rowBelow, rowOf, step, type Spot } from '@/pages/Library/layout'
import { extendTo, keepOnly, NOTHING, selectAll, toggle, toggleAll } from '@/pages/Library/selection'
import { readLook } from '@/pages/Library/useView'
import { countPlaces, filterClips, groupByDay, NO_FILTERS, sortClips, stillThere, type Filters, type Place, type Sort } from '@/pages/Library/view'

const LIMIT = DISCORD_LIMIT_BYTES.standard
const NOW = new Date(2026, 11, 21, 15, 0).getTime()
const HOUR = 3_600_000

function clip(patch: Partial<Omit<Clip, 'upload'>> & { upload?: Partial<ClipUpload> } = {}): Clip {
  return {
    id: 'a', kind: 'clip', title: 'Clip', filePath: '/clips/a.mp4', hasThumbnail: true, createdAt: NOW, durationMs: 30_000,
    sizeBytes: 18 * MIB, width: 1920, height: 1080, fps: 60, codec: 'h264', audioTracks: 1, app: null, markers: [], collectionIds: [],
    favourite: false, sourceClipId: null, fileMissing: false, black: false, ...patch,
    upload: { state: 'none', progress: 0, error: null, messageUrl: null, uploadedAt: null, server: null, ...patch.upload },
  }
}

describe('filtering', () => {
  const clips = [
    clip({ id: 'fav', title: 'Épica jugada final', favourite: true, app: 'Hades', upload: { state: 'uploaded' } }),
    clip({ id: 'refused', title: 'Boss fight', app: 'Hades', collectionIds: ['best'], durationMs: 30_020, upload: { state: 'too_big' } }),
    clip({ id: 'huge', title: 'Boss fight, second try', kind: 'recording', sizeBytes: 1812 * MIB, durationMs: 1_284_000, createdAt: NOW - 8 * 24 * HOUR }),
    clip({ id: 'posted-huge', title: 'Old one', sizeBytes: 45 * MIB, createdAt: NOW - 16 * HOUR, upload: { state: 'uploaded' } }),
    clip({ id: 'shot', title: 'Finish line', kind: 'screenshot', durationMs: 0, sizeBytes: 2 * MIB }),
    clip({ id: 'gone', title: 'Launch glitch', fileMissing: true }),
  ]
  const ids = ({ place = 'all', search = '', ...filters }: Partial<Filters> & { place?: Place; search?: string }): string[] =>
    filterClips(clips, { place, search, filters: { ...NO_FILTERS, ...filters } }, { limitBytes: LIMIT, now: NOW }).map(({ id }) => id)

  it('shows what belongs to each place', () => {
    expect(ids({})).toHaveLength(6)
    expect(ids({ place: 'favourites' })).toEqual(['fav'])
    expect(ids({ place: 'recordings' })).toEqual(['huge'])
    expect(ids({ place: 'screenshots' })).toEqual(['shot'])
    expect(ids({ place: 'missing' })).toEqual(['gone'])
    expect(ids({ place: 'collection:best' })).toEqual(['refused'])
    expect(ids({ place: 'app:Hades' })).toEqual(['fav', 'refused'])
  })
  it('leaves out of "Not on Discord" what can no longer be posted', () => expect(ids({ place: 'not_uploaded' })).toEqual(['refused', 'huge', 'shot']))
  it('counts every place the way it is filtered', () => {
    const { places, apps } = countPlaces(clips)
    for (const place of ['all', 'favourites', 'recordings', 'screenshots', 'not_uploaded', 'missing', 'collection:best'] as Place[]) expect(places.get(place)).toBe(ids({ place }).length)
    expect(apps).toEqual([{ name: 'Hades', count: 2 }])
  })
  it('leaves a place that is gone, but not one that is only empty', () => {
    const collections: Collection[] = [{ id: 'new', name: 'New', createdAt: 0 }]
    const there = (place: Place, list = clips): boolean => stillThere(place, collections, countPlaces(list))
    expect([there('collection:new'), there('collection:best'), there('app:Hades'), there('app:Portal'), there('favourites', []), there('missing'), there('missing', [])])
      .toEqual([true, false, true, false, true, true, false])
  })
  it('searches titles and apps for every word, ignoring order, capitals, accents and extra spaces', () => {
    expect(ids({ search: '  FINAL epica ' })).toEqual(['fav'])
    expect(ids({ search: 'boss second' })).toEqual(['huge'])
    expect(ids({ search: 'hades boss' })).toEqual(['refused'])
    expect(ids({ search: 'boss', place: 'favourites' })).toEqual([])
    expect(ids({ search: '   ' })).toHaveLength(6)
  })
  it('combines kinds, and every other filter on top', () => {
    expect(ids({ kinds: ['recording', 'screenshot'] })).toEqual(['huge', 'shot'])
    expect(ids({ kinds: ['recording', 'screenshot'], size: 'huge' })).toEqual(['huge'])
  })
  it('uses calendar days for dates, with both ends of a range included', () => {
    expect(ids({ date: 'today' })).not.toContain('posted-huge')
    expect(ids({ date: 'week' })).toContain('posted-huge')
    expect(ids({ date: 'week' })).not.toContain('huge')
    expect(ids({ date: 'month' })).toHaveLength(6)
    expect(ids({ date: { from: '2026-12-13', to: '2026-12-20' } })).toEqual(['huge', 'posted-huge'])
    expect(ids({ date: { from: '', to: '2026-12-13' } })).toEqual(['huge'])
  })
  it('takes a 30 second clip that is a little longer as 30 seconds, and gives pictures no length', () => {
    expect(ids({ length: 'short' })).toEqual(['fav', 'refused', 'posted-huge', 'gone'])
    expect(ids({ length: 'very_long' })).toEqual(['huge'])
  })
  it('counts files over the limit as too big before they are tried, but not once posted', () => {
    expect(ids({ size: 'too_big' })).toEqual(['refused', 'huge'])
    expect(ids({ size: 'fits' })).toEqual(['fav', 'shot', 'gone'])
  })
})

describe('sorting', () => {
  const clips = [
    clip({ id: 'a', title: 'Clip 10', createdAt: 3, sizeBytes: 5, durationMs: 1 }), clip({ id: 'b', title: 'clip 9', createdAt: 2, sizeBytes: 9, durationMs: 1 }),
    clip({ id: 'c', title: 'Álamo', createdAt: 1, sizeBytes: 5, durationMs: 7 }),
  ]
  it.each<[Sort, string]>([['newest', 'abc'], ['oldest', 'cba'], ['largest', 'bac'], ['longest', 'cab'], ['name', 'cba']])('%s', (sort, order) => {
    expect(sortClips(clips, sort).map(({ id }) => id).join('')).toBe(order)
    expect(clips.map(({ id }) => id).join('')).toBe('abc')
  })
})

describe('grouping by day', () => {
  it('names today and yesterday and uses calendar days, not 24-hour spans', () => {
    const lateYesterday = new Date(2026, 11, 20, 23, 59).getTime()
    const times = [NOW, NOW - 14 * HOUR, lateYesterday, new Date(2025, 11, 21).getTime()]
    const days = groupByDay(times.map((createdAt) => clip({ createdAt })), NOW)
    expect(days.map(({ count }) => count)).toEqual([2, 1, 1])
    expect(days.map(({ label }) => label).slice(0, 2)).toEqual(['Today', 'Yesterday'])
    expect(days[2]!.label).toContain('2025')
    expect(groupByDay(times.toReversed().map((createdAt) => clip({ createdAt })), NOW).map(({ count }) => count)).toEqual([1, 1, 2])
  })
  it('handles an empty library', () => expect(groupByDay([], NOW)).toEqual([]))
})

describe('layout', () => {
  // Rows of three: 0 1 2 / 3 4, then a day with 5 alone, then 6 7 8 / 9
  const days = [5, 1, 4].map((count, index) => ({ key: `${index}`, label: `Day ${index}`, count }))
  const layout = layOut(days, { columns: 3, rowHeight: 100, rowGap: 10, headHeight: 30, blockGap: 20 })

  it('puts rows under the heading of their day', () => {
    expect(layout.rows.map(({ top, start, end }) => [top, start, end])).toEqual([[30, 0, 3], [140, 3, 5], [290, 5, 6], [440, 6, 9], [550, 9, 10]])
    expect(layout.blocks.map(({ top, height }) => [top, height])).toEqual([[0, 240], [260, 130], [410, 240]])
    expect(layout.height).toBe(650)
  })
  it('finds rows by clip and by place', () => {
    expect([0, 2, 3, 5, 9].map((index) => rowOf(layout.rows, index))).toEqual([0, 0, 1, 2, 4])
    expect([0, 129, 130, 9999].map((line) => rowBelow(layout, line))).toEqual([0, 0, 1, 4])
  })
  it('fits as many columns as there is room for, and at least one', () => {
    expect([columnsFor(100, 200, 12), columnsFor(411, 200, 12), columnsFor(412, 200, 12)]).toEqual([1, 1, 2])
  })
  it('moves with the arrows as the tiles lie, and keeps its column through shorter rows', () => {
    const walk = (index: number, ...keys: string[]): number =>
      keys.reduce<Spot>((spot, key) => step(layout, spot, key, 2) ?? spot, { index, column: index - layout.rows[rowOf(layout.rows, index)]!.start }).index
    expect(walk(2, 'ArrowRight')).toBe(3)
    expect(walk(3, 'ArrowLeft')).toBe(2)
    expect(walk(2, 'ArrowDown')).toBe(4)
    expect(walk(2, 'ArrowDown', 'ArrowDown', 'ArrowDown')).toBe(8)
    expect(walk(8, 'ArrowUp', 'ArrowUp', 'ArrowUp')).toBe(2)
    expect([walk(0, 'ArrowUp'), walk(0, 'ArrowLeft'), walk(9, 'ArrowDown'), walk(9, 'ArrowRight')]).toEqual([0, 0, 9, 9])
    expect([walk(4, 'Home'), walk(4, 'End'), walk(1, 'PageDown'), walk(7, 'PageUp')]).toEqual([0, 9, 5, 4])
    expect(step(layout, { index: 0, column: 0 }, 'a', 2)).toBeNull()
  })
})

describe('selecting', () => {
  const order = ['a', 'b', 'c', 'd', 'e', 'f']
  const ids = ({ ids: chosen }: { ids: ReadonlySet<string> }): string => [...chosen].sort().join('')

  it('grows and shrinks a range in both directions, without losing what was chosen before', () => {
    const one = toggle(toggle(NOTHING, 'f'), 'c')
    expect(ids(extendTo(one, 'e', order))).toBe('cdef')
    expect(ids(extendTo(extendTo(one, 'e', order), 'd', order))).toBe('cdf')
    expect(ids(extendTo(extendTo(one, 'e', order), 'a', order))).toBe('abcf')
  })
  it('starts a range where the keyboard is when nothing is chosen', () => {
    expect(ids(extendTo(NOTHING, 'c', order, 'b'))).toBe('bc')
    expect(ids(extendTo(toggle(toggle(NOTHING, 'f'), 'f'), 'c', order, 'b'))).toBe('bc')
    expect(ids(extendTo(NOTHING, 'c', order))).toBe('c')
  })
  it('takes a whole day in, and out again', () => {
    const day = toggleAll(toggle(NOTHING, 'b'), ['a', 'b'])
    expect(ids(day)).toBe('ab')
    expect(ids(toggleAll(day, ['a', 'b']))).toBe('')
  })
  it('forgets clips that are no longer shown, and stays the same object otherwise', () => {
    const all = selectAll(order)
    expect(ids(keepOnly(all, ['b', 'e', 'x']))).toBe('be')
    expect(keepOnly(all, order)).toBe(all)
    expect(ids(extendTo(keepOnly(all, ['b', 'e']), 'e', ['b', 'e']))).toBe('be')
  })
})

describe('dropping files', () => {
  it('knows its own clips by their path, however the system spells it', () => {
    const clips = [clip({ id: 'mac', filePath: '/Users/me/Movies/Épica.mp4'.normalize('NFC') }), clip({ id: 'win', filePath: 'C:\\Clips\\Win.mp4' })]
    expect(sortDropped(['/Users/me/Movies/Épica.mp4'.normalize('NFD'), 'c:\\clips\\win.mp4', '/tmp/Win.mp4'], clips)).toEqual({ known: ['mac', 'win'], foreign: ['/tmp/Win.mp4'] })
  })
})

describe('remembered look', () => {
  it('survives damage and values it does not know', () => {
    const fresh = { size: 'm', sort: 'newest', side: true }
    for (const saved of [null, 'null', '{oops', '{"size":"xl","sort":3}']) expect(readLook(saved)).toEqual(fresh)
    expect(readLook('{"size":"list","sort":"name","side":false}')).toEqual({ size: 'list', sort: 'name', side: false })
  })
})

describe('Discord status', () => {
  const friends: DiscordServer = { id: '1', name: 'Friends', channel: 'clips', channelUrl: null, problem: null }
  const runners: DiscordServer = { ...friends, id: '2', name: 'Runners' }
  const signedIn = (servers: DiscordServer[], mainId: string | null = '1'): DiscordConnection => ({ name: 'Robin', status: 'ok', connectedAt: 0, servers, mainId })
  const discord = signedIn([friends])
  const context: DiscordContext = { discord, limitBytes: LIMIT, autoUpload: true, now: NOW }
  const status = (input: Parameters<typeof clip>[0], patch: Partial<DiscordContext> = {}) => discordStatus(clip(input), { ...context, ...patch })
  const actions = (...input: Parameters<typeof status>) => status(...input).actions

  it('offers the action that fits each state', () => {
    expect(actions({})).toEqual(['upload'])
    expect(actions({ upload: { state: 'queued' } })).toEqual(['cancel'])
    expect(actions({ upload: { state: 'uploading' } })).toEqual(['cancel'])
    expect(actions({ upload: { state: 'uploaded', messageUrl: 'https://discord.com/x' } })).toEqual(['open', 'again'])
    expect(actions({ upload: { state: 'uploaded' } })).toEqual(['again'])
    expect(actions({ upload: { state: 'failed', error: 'rejected' } })).toEqual(['retry'])
    expect(actions({ sizeBytes: 41 * MIB, upload: { state: 'too_big' } })).toEqual(['shrink', 'trimToFit', 'changeLimit'])
    expect(actions({ sizeBytes: 41 * MIB })).toEqual(['shrink', 'trimToFit', 'changeLimit'])
  })
  it('names the server a clip goes to or went to, when it is known', () => {
    const server = { id: '2', name: 'Runners' }
    expect(status({ upload: { state: 'uploading', progress: 0.42, server } }).text).toBe('Uploading to Runners, 42% done.')
    expect(status({ upload: { state: 'uploading', progress: 0.42 } }).text).toBe('Uploading, 42% done.')
    expect(status({ upload: { state: 'uploaded', uploadedAt: NOW - 9 * 60_000, server } }).text).toBe('Uploaded to Runners 9 min ago.')
    expect(status({ upload: { state: 'uploaded', uploadedAt: NOW - 9 * 60_000 } }).text).toBe('Uploaded to Discord 9 min ago.')
    expect(status({}, { discord: signedIn([friends, runners]) }).text).toBe('Not on Discord yet.')
    expect(status({}, { discord: signedIn([{ ...friends, problem: 'no_channel' }, runners]) }).text).toBe('Not on Discord yet. It would go to Runners.')
  })
  it('asks to sign in first', () => {
    const revoked = { ...discord, status: 'revoked' as const }
    expect(actions({}, { discord: { ...signedIn([], null), status: 'moved' } })).toEqual(['connect'])
    expect(actions({}, { discord: null })).toEqual(['connect'])
    expect(actions({}, { discord: revoked })).toEqual(['reconnect'])
    expect(actions({ upload: { state: 'failed', error: 'revoked' } }, { discord: revoked })).toEqual(['reconnect'])
    expect(actions({ upload: { state: 'uploaded', messageUrl: 'https://discord.com/x' } }, { discord: null })).toEqual(['open'])
  })
  it('says what a server needs when nothing can be posted', () => {
    expect(actions({}, { discord: signedIn([], null) })).toEqual(['setUp'])
    expect(status({}, { discord: signedIn([{ ...friends, problem: 'no_channel' }]) })).toMatchObject({ text: expect.stringContaining('in Friends right now'), actions: ['check'] })
    expect(status({}, { discord: signedIn([{ ...friends, problem: 'not_allowed' }]) })).toMatchObject({ text: 'Friends doesn’t let you post clips right now.', actions: ['check'] })
    expect(actions({ upload: { state: 'uploaded' } }, { discord: signedIn([{ ...friends, problem: 'not_allowed' }]) })).toEqual([])
  })
  it('explains an upload that its server refused, and what helps there', () => {
    const upload = { state: 'failed', error: 'no_channel', server: { id: '1', name: 'Friends' } } as const
    const refused = { ...upload, error: 'not_allowed' } as const
    const closed = (problem: DiscordServer['problem'], ...others: DiscordServer[]) => ({ discord: signedIn([{ ...friends, problem }, ...others]) })
    expect(status({ upload }, closed('no_channel'))).toMatchObject({ tone: 'bad', text: expect.stringContaining('has to type /clipline'), actions: ['check'] })
    expect(status({ upload: refused }, closed('not_allowed'))).toMatchObject({ tone: 'bad', text: 'Friends doesn’t let you post clips right now.', actions: ['retry'] })
    expect(actions({ upload }, closed('no_channel', runners))).toEqual(['check', 'elsewhere'])
    expect(actions({ upload: refused }, closed('not_allowed', runners))).toEqual(['retry', 'elsewhere'])
    // It works again
    expect(status({ upload }).text).toContain('It has one now')
    expect(actions({ upload })).toEqual(['retry'])
    expect(status({ upload: refused }).text).toContain('did not let you post')
    // The person left the server, or the bot did
    expect(actions({ upload }, { discord: signedIn([runners], '2') })).toEqual(['check', 'elsewhere'])
    expect(actions({ upload: refused }, { discord: signedIn([runners], '2') })).toEqual(['retry', 'elsewhere'])
  })
  it('explains a waiting clip when auto-upload is off', () => {
    expect(actions({ upload: { state: 'queued' } }, { autoUpload: false })).toEqual(['uploadNow', 'cancel'])
    expect(actions({ upload: { state: 'queued', error: 'offline' } }, { autoUpload: false })).toEqual(['cancel'])
  })
  it('does not claim a clip is over a limit it is under', () => {
    const { text, actions: ways } = status({ sizeBytes: 41 * MIB, upload: { state: 'too_big' } }, { limitBytes: DISCORD_LIMIT_BYTES.level2 })
    expect(text).not.toContain("Discord's limit for your server is")
    expect(ways).toEqual(['shrink', 'trimToFit', 'retry'])
  })
  it('never offers to post a missing file, but still opens the copy on Discord', () => {
    expect(actions({ fileMissing: true })).toEqual([])
    expect(actions({ fileMissing: true, upload: { state: 'uploaded', messageUrl: 'https://discord.com/x' } })).toEqual(['open'])
  })
})

describe('wording', () => {
  it('states sizes so the two numbers never look equal', () => {
    expect(overLimitSentence(41 * MIB, LIMIT)).toBe("This clip is 41 MB. Discord's limit for your server is 20 MB.")
    expect(overLimitSentence(LIMIT + 1000, LIMIT)).toBe("This clip is just over 20 MB, which is Discord's limit for your server.")
  })
  it.each([[1000, '1 second'], [30_000, '30 seconds'], [59_700, '1 minute'], [60_000, '1 minute'], [1_284_000, '21 min 24 s'], [3_600_000, '1 hour'], [3_840_000, '1 h 4 min']])(
    'says %i ms as "%s"',
    (ms, words) => expect(lengthInWords(ms)).toBe(words),
  )
  it('shows tenths while trimming', () => {
    expect(lengthInWords(12_440, true)).toBe('12.4 seconds')
    expect(lengthInWords(59_990, true)).toBe('1 minute')
    expect(timeWithTenths(12_440)).toBe('0:12.4')
    expect(timeWithTenths(59_980)).toBe('1:00.0')
  })
  it('reads naturally in the middle of a sentence', () => {
    expect(whenInSentence(NOW, NOW)).toBe('just now')
    expect(whenInSentence(NOW - 2 * HOUR, NOW)).toMatch(/^today at /)
  })
  it('uses the names each system uses', () => {
    expect(placeNames('win32')).toEqual({ trash: 'Recycle Bin', show: 'Show in Explorer' })
    expect(placeNames('darwin')).toEqual({ trash: 'Trash', show: 'Show in Finder' })
  })
})
