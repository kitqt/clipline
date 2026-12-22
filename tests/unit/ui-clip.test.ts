import { describe, expect, it } from 'vitest'
import { DISCORD_LIMIT_BYTES, MIB } from '@shared/constants'
import type { Clip } from '@shared/types'
import { buildEdit, expectedBytes, exportOptions, finishedMs, heardVolume, isPlainCut, looksSoft, newDraft, type Draft, type SaveChoices } from '@/pages/Clip/draft'
import { estimateBytes, fitOf, longestThatFits, trimLimit } from '@/pages/Clip/fit'
import { begin, change, redo, settle, undo } from '@/pages/Clip/history'
import { addMoment } from '@/pages/Clip/moments'
import { joined, lengthMs, moveEdge, pieceAt, piecesOf, playableFrom, playedAt, removePart, restore, snap, sourceAt, splitAt } from '@/pages/Clip/parts'
import { cropBox, fitInside, moveCrop, outputSize } from '@/pages/Clip/shape'
import { layoutText, newText } from '@/pages/Clip/text'
import { follow, fromFraction, moveBy, ticksOf, toFraction, viewAround, zoomBy } from '@/pages/Clip/view'

const LIMIT = DISCORD_LIMIT_BYTES.standard

function clip(patch: Partial<Clip> = {}): Clip {
  return {
    id: 'a', kind: 'clip', title: 'Clip', filePath: '/clips/a.mp4', hasThumbnail: true, createdAt: 0, durationMs: 30_000, sizeBytes: 18 * MIB,
    width: 1920, height: 1080, fps: 60, codec: 'h264', audioTracks: 1, app: null, markers: [], collectionIds: [], favourite: false, sourceClipId: null,
    fileMissing: false, black: false, upload: { state: 'none', progress: 0, error: null, messageUrl: null, uploadedAt: null, server: null }, ...patch,
  }
}
const part = (startMs: number, endMs: number) => ({ startMs, endMs })

describe('cutting into parts', () => {
  const whole = [part(0, 30_000)]

  it('splits, takes out the middle and brings it back', () => {
    const three = splitAt(splitAt(whole, 10_000), 20_000)
    expect(three).toEqual([part(0, 10_000), part(10_000, 20_000), part(20_000, 30_000)])
    const two = removePart(three, 1)
    expect(two).toEqual([part(0, 10_000), part(20_000, 30_000)])
    expect(piecesOf(two, 30_000).map((piece) => piece.part)).toEqual([0, null, 1])
    expect(restore(two, piecesOf(two, 30_000)[1]!)).toEqual(three)
  })
  it('does not split outside a part or so close to an edge that nothing is left', () => {
    const parts = [part(5000, 10_000)]
    for (const ms of [0, 5050, 9950, 20_000]) expect(splitAt(parts, ms)).toBe(parts)
  })
  it('never takes out the last part', () => expect(removePart(whole, 0)).toBe(whole))
  it('covers the whole clip with pieces, and finds the one at a moment', () => {
    const pieces = piecesOf([part(2000, 4000), part(4000, 9000)], 10_000)
    expect(pieces).toEqual([{ ...part(0, 2000), part: null }, { ...part(2000, 4000), part: 0 }, { ...part(4000, 9000), part: 1 }, { ...part(9000, 10_000), part: null }])
    expect([0, 1999, 2000, 4000, 9500, 10_000].map((ms) => pieceAt(pieces, ms))).toEqual([0, 0, 1, 2, 3, 3])
  })
  it('stops an edge at the neighbour, at the ends of the clip and at the shortest length', () => {
    const parts = [part(1000, 5000), part(8000, 12_000)]
    expect(moveEdge(parts, 1, 'start', 3000, 30_000)[1]).toEqual(part(5000, 12_000))
    expect(moveEdge(parts, 0, 'end', 9000, 30_000)[0]).toEqual(part(1000, 8000))
    expect(moveEdge(parts, 0, 'start', -400, 30_000)[0]).toEqual(part(0, 5000))
    expect(moveEdge(parts, 1, 'end', 99_000, 30_000)[1]).toEqual(part(8000, 30_000))
    expect(moveEdge(parts, 0, 'end', 0, 30_000)[0]).toEqual(part(1000, 1200))
  })
  it('leaves a clip that is already shorter than the shortest part alone', () => {
    expect(moveEdge([part(0, 90)], 0, 'start', 50, 90)).toEqual([part(0, 90)])
  })
  it('snaps to the nearest target within reach only', () => {
    expect(snap(1040, [900, 1000, 3000], 50)).toBe(1000)
    expect(snap(1200, [900, 1000, 3000], 50)).toBe(1200)
    expect(snap(1200, [], 50)).toBe(1200)
  })
  it('joins parts that touch without changing the ones it was given', () => {
    const parts = [part(0, 10), part(10, 20), part(30, 40)]
    expect(joined(parts)).toEqual([part(0, 20), part(30, 40)])
    expect(parts[0]).toEqual(part(0, 10))
  })
})

describe('time in the clip and in the result', () => {
  const parts = [part(2000, 5000), part(10_000, 14_000)]

  it('leaves out what was taken out', () => {
    expect([0, 2000, 3000, 7000, 11_000, 20_000].map((ms) => playedAt(parts, ms))).toEqual([0, 0, 1000, 3000, 4000, 7000])
  })
  it('finds the way back', () => {
    expect([-5, 0, 2999, 3000, 6999, 99_999].map((ms) => sourceAt(parts, ms))).toEqual([2000, 2000, 4999, 10_000, 13_999, 14_000])
    for (const ms of [2000, 4321, 10_000, 13_000]) expect(sourceAt(parts, playedAt(parts, ms))).toBe(ms)
  })
  it('jumps over gaps while playing and stops after the last part', () => {
    expect(playableFrom(parts, 0)).toBe(2000)
    expect(playableFrom(parts, 3000)).toBe(3000)
    expect(playableFrom(parts, 4995)).toBe(10_000)
    expect(playableFrom(parts, 14_000)).toBeNull()
  })
})

describe('the visible stretch', () => {
  it('maps the timeline both ways, including when zoomed in', () => {
    const view = viewAround(part(30_000, 40_000), 600_000)
    expect(view).toEqual(part(25_000, 45_000))
    expect(fromFraction(toFraction(33_000, view), view)).toBeCloseTo(33_000)
    expect(fromFraction(-3, view)).toBe(25_000)
    expect(fromFraction(7, view)).toBe(45_000)
    expect(viewAround(part(0, 1000), 5000)).toEqual(part(0, 3000))
  })
  it('zooms around a moment that stays in place, and never past the clip', () => {
    const view = zoomBy(part(0, 60_000), 2, 45_000, 60_000)
    expect(lengthMs(view)).toBe(30_000)
    expect(toFraction(45_000, view)).toBeCloseTo(0.75)
    expect(zoomBy(view, 0.01, 45_000, 60_000)).toEqual(part(0, 60_000))
    expect(lengthMs(zoomBy(view, 1e9, 45_000, 60_000))).toBe(1000)
    expect(zoomBy(part(0, 400), 4, 200, 400)).toEqual(part(0, 400))
  })
  it('moves within the clip and follows a moment that left', () => {
    expect(moveBy(part(10_000, 20_000), -50_000, 60_000)).toEqual(part(0, 10_000))
    expect(moveBy(part(10_000, 20_000), 90_000, 60_000)).toEqual(part(50_000, 60_000))
    const view = part(10_000, 20_000)
    expect(follow(view, 15_000, 60_000)).toBe(view)
    expect(follow(view, 30_000, 60_000)).toEqual(part(29_000, 39_000))
  })
  it.each([[30_000, 800], [3_600_000, 800], [1000, 500], [36_000_000, 400]])('writes round moments that do not touch: %i ms on %i px', (durationMs, width) => {
    const { stepMs, at } = ticksOf(part(0, durationMs), width, 64)
    expect(at.length).toBeGreaterThan(1)
    expect(at.length).toBeLessThanOrEqual(width / 64 + 1)
    expect(at.every((ms) => ms % stepMs === 0)).toBe(true)
  })
})

describe('trimming to a size', () => {
  const source = { durationMs: 60_000, sizeBytes: 41 * MIB }

  it('counts the second that may be added before the start', () => {
    expect(estimateBytes(part(0, 60_000), source)).toBe(source.sizeBytes)
    expect(estimateBytes(part(30_000, 59_000), source)).toBe(source.sizeBytes / 2)
    expect(estimateBytes(part(0, 0), { durationMs: 0, sizeBytes: 5 })).toBe(5)
  })
  it('separates a safe fit from a close one', () => {
    expect(fitOf(LIMIT * 0.94, LIMIT)).toBe('fits')
    expect(fitOf(LIMIT * 0.98, LIMIT)).toBe('close')
    expect(fitOf(LIMIT + 1, LIMIT)).toBe('too_big')
  })
  it.each([
    ['a minute at 41 MB', source],
    ['a 21 minute recording', { durationMs: 1_284_000, sizeBytes: 812 * MIB }],
    ['just over the limit', { durationMs: 30_000, sizeBytes: LIMIT + 1 }],
    ['within the safety margin', { durationMs: 30_000, sizeBytes: Math.round(LIMIT * 0.97) }],
  ])('finds the longest part that fits, up to the end: %s', (_name, input) => {
    const range = longestThatFits(input, LIMIT)
    expect(range.endMs).toBe(input.durationMs)
    expect(fitOf(estimateBytes(range, input), LIMIT)).toBe('fits')
    // 100 ms more would no longer be a safe fit.
    expect(fitOf(estimateBytes({ ...range, startMs: range.startMs - 100 }, input), LIMIT)).not.toBe('fits')
  })
  it('keeps the whole clip when it already fits, and one second when nothing does', () => {
    expect(longestThatFits({ durationMs: 30_000, sizeBytes: MIB }, LIMIT)).toEqual(part(0, 30_000))
    expect(lengthMs(longestThatFits({ durationMs: 10_000, sizeBytes: 2000 * MIB }, LIMIT))).toBe(1000)
  })
  it('aims for a lower limit when Discord refused a file the settings allow', () => {
    expect(trimLimit(41 * MIB, true, DISCORD_LIMIT_BYTES.standard)).toBe(DISCORD_LIMIT_BYTES.standard)
    expect(trimLimit(41 * MIB, true, DISCORD_LIMIT_BYTES.level2)).toBe(DISCORD_LIMIT_BYTES.standard)
    expect(trimLimit(18 * MIB, true, DISCORD_LIMIT_BYTES.standard)).toBe(9 * MIB)
    expect(trimLimit(41 * MIB, false, DISCORD_LIMIT_BYTES.level2)).toBe(DISCORD_LIMIT_BYTES.level2)
  })
})

describe('shape of the picture', () => {
  const wide = { width: 1920, height: 1080 }

  it('cuts the largest piece of a shape and keeps it on the picture', () => {
    expect(cropBox(wide, null)).toEqual({ x: 0, y: 0, width: 1, height: 1 })
    const phone = cropBox(wide, { aspect: '9:16', x: 0.5, y: 0.5 })
    expect(phone.width).toBeCloseTo(0.3164, 3)
    expect(phone).toMatchObject({ y: 0, height: 1 })
    expect(cropBox(wide, { aspect: '9:16', x: 0, y: 0.5 }).x).toBe(0)
    expect(cropBox({ width: 1080, height: 1920 }, { aspect: '16:9', x: 0.5, y: 1 })).toMatchObject({ x: 0, width: 1, y: 1 - 0.31640625 })
  })
  it('does not lose the way when dragged past the edge', () => {
    const far = moveCrop(wide, { aspect: '1:1', x: 0.5, y: 0.5 }, 9, 9)
    expect(far.x).toBeCloseTo(1 - 0.28125)
    expect(far.y).toBe(0.5)
    expect(moveCrop(wide, far, -0.1, 0).x).toBeCloseTo(far.x - 0.1)
  })
  it('gives even sizes, never larger than the original', () => {
    expect(outputSize(wide, null, null)).toEqual(wide)
    expect(outputSize(wide, { aspect: '9:16', x: 0.5, y: 0.5 }, null)).toEqual({ width: 608, height: 1080 })
    expect(outputSize(wide, null, 720)).toEqual({ width: 1280, height: 720 })
    expect(outputSize(wide, null, 2160)).toEqual(wide)
  })
  it('fits a shape into the room there is', () => {
    expect(fitInside(16 / 9, { width: 1600, height: 1600 })).toEqual({ x: 0, y: 350, width: 1600, height: 900 })
    expect(fitInside(9 / 16, { width: 1600, height: 1600 })).toEqual({ x: 350, y: 0, width: 900, height: 1600 })
  })
})

describe('text on the picture', () => {
  const measure = (line: string, px: number): number => line.length * px * 0.5
  const picture = { width: 1000, height: 500 }

  it('keeps the box on the picture', () => {
    const { x, y, width, height } = layoutText({ ...newText(1), x: 0, y: 1 }, picture, measure)
    expect(x).toBe(0)
    expect(y + height).toBe(500)
    expect(width).toBeGreaterThan(0)
  })
  it('wraps long lines, keeps typed ones, and does not drop a word that is too long', () => {
    expect(layoutText({ ...newText(1), words: 'one\ntwo' }, picture, measure).lines).toEqual(['one', 'two'])
    const { lines } = layoutText({ ...newText(1), words: `${'word '.repeat(20)}${'x'.repeat(80)}`, size: 0.2 }, picture, measure)
    expect(lines.length).toBeGreaterThan(5)
    expect(lines.join(' ')).toBe(`${'word '.repeat(20)}${'x'.repeat(80)}`)
  })
  it('looks the same at every size', () => {
    const small = layoutText(newText(1), picture, measure)
    const large = layoutText(newText(1), { width: 2000, height: 1000 }, measure)
    expect(large.x).toBeCloseTo(small.x * 2)
    expect(large.height).toBeCloseTo(small.height * 2)
  })
})

describe('undo and redo', () => {
  it('goes back and forth, and forgets what was undone after a new change', () => {
    let history = change(change(begin(1), 2), 3)
    history = undo(history)
    expect(history.present).toBe(2)
    expect(redo(history).present).toBe(3)
    history = change(history, 9)
    expect(redo(history).present).toBe(9)
    expect(undo(undo(undo(history))).present).toBe(1)
  })
  it('counts one drag as one step', () => {
    let history = change(change(change(begin(0), 1, 'edge'), 2, 'edge'), 3, 'edge')
    expect(undo(history).present).toBe(0)
    history = change(settle(history), 4, 'edge')
    expect(undo(history).present).toBe(3)
  })
  it('ignores a change that changes nothing', () => {
    const history = begin({})
    expect(change(history, history.present)).toBe(history)
  })
})

describe('saving', () => {
  const choices: SaveChoices = { format: 'mp4', size: 'original', maxHeight: null, fps: null }
  const draft = (patch: Partial<Draft> = {}, of = clip()): Draft => ({ ...newDraft(of), ...patch })

  it('sends one part when a split was not used', () => {
    const edit = buildEdit(draft({ parts: [part(0, 10_000), part(10_000, 30_000)] }), null)
    expect(edit).toEqual({ parts: [part(0, 30_000)], speed: 1, volumes: [1], crop: null, overlay: null })
  })
  it('knows when nothing but the ends changed', () => {
    expect(isPlainCut(draft({ parts: [part(3000, 9000)] }))).toBe(true)
    expect(isPlainCut(draft({ texts: [{ ...newText(1), words: ' ' }] }))).toBe(true)
    expect(isPlainCut(draft({ parts: [part(0, 9000), part(10_000, 30_000)] }))).toBe(false)
    expect(isPlainCut(draft({ speed: 2 }))).toBe(false)
    expect(isPlainCut(draft({ volumes: [0.5] }))).toBe(false)
  })
  it('never puts a GIF or a sound file into the library', () => {
    expect(exportOptions(choices, 'library', LIMIT)).toEqual({ format: 'mp4', maxBytes: null, maxHeight: null, fps: null, to: 'library' })
    expect(exportOptions({ ...choices, size: 'discord' }, 'file', LIMIT)).toMatchObject({ maxBytes: LIMIT, to: 'file' })
    expect(exportOptions({ ...choices, format: 'gif', size: 'discord', maxHeight: 480, fps: 15 }, 'library', LIMIT)).toEqual({ format: 'gif', maxBytes: null, maxHeight: 480, fps: 15, to: 'file' })
    expect(exportOptions({ ...choices, format: 'mp3', maxHeight: 480 }, 'library', LIMIT)).toEqual({ format: 'mp3', maxBytes: null, maxHeight: null, fps: null, to: 'file' })
  })
  it('counts the speed in the length and the size', () => {
    expect(finishedMs(draft({ speed: 2 }))).toBe(15_000)
    expect(expectedBytes(clip(), draft(), choices, LIMIT)).toBe(18 * MIB)
    expect(expectedBytes(clip(), draft({ speed: 2 }), choices, LIMIT)).toBe(9 * MIB)
    expect(expectedBytes(clip(), draft(), { ...choices, maxHeight: 720 }, LIMIT)).toBeLessThan(12 * MIB)
  })
  it('never expects more than the chosen size', () => {
    const big = clip({ durationMs: 1_284_000, sizeBytes: 812 * MIB })
    expect(expectedBytes(big, draft({}, big), { ...choices, size: 'discord' }, LIMIT)).toBeLessThan(LIMIT)
    expect(looksSoft(big, draft({}, big), { ...choices, size: 'discord' }, LIMIT)).toBe(true)
    expect(looksSoft(clip(), draft(), { ...choices, size: 'discord' }, LIMIT)).toBe(false)
  })
  it('plays the louder of two separate volumes, because the player has only the mix', () => {
    const recording = clip({ kind: 'recording', audioTracks: 3 })
    expect(newDraft(recording).volumes).toEqual([1, 1, 1])
    expect(heardVolume(recording, [1, 0.2, 0.7])).toBe(0.7)
    expect(heardVolume(recording, [1, 0, 0])).toBe(0)
    expect(heardVolume(clip(), [0.4])).toBe(0.4)
    expect(heardVolume(clip({ audioTracks: 0 }), [])).toBe(1)
  })
})

describe('marked moments', () => {
  it('stay in order and are not marked twice', () => {
    expect(addMoment([1000, 9000], 4000.4)).toEqual([1000, 4000, 9000])
    expect(addMoment([1000, 9000], 1100)).toEqual([1000, 9000])
  })
})
