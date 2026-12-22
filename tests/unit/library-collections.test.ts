import { expect, it, vi } from 'vitest'
import { setUp } from './library-setup'

const test = setUp()
const code = (expected: string) => expect.objectContaining({ name: 'AppError', code: expected })
const idsOf = (clipId: string): string[] => test.library.get(clipId)!.collectionIds

it('groups clips, and a clip can be in several', async () => {
  const [one, two] = [await test.add('1.mp4'), await test.add('2.mp4')]
  const lists = vi.fn()
  test.library.onCollections(lists)
  const best = test.library.createCollection('  Best   of 2026 ')
  const fails = test.library.createCollection('Fails')
  expect(best.name).toBe('Best of 2026')
  expect(lists).toHaveBeenLastCalledWith([best, fails])

  const news = vi.fn()
  test.library.onUpserted(news)
  test.library.putInCollection(best.id, [one.id, two.id, 'no such clip'], true)
  test.library.putInCollection(fails.id, [one.id], true)
  expect(idsOf(one.id).sort()).toEqual([best.id, fails.id].sort())
  expect(news).toHaveBeenCalledTimes(3)
  test.library.putInCollection(fails.id, [one.id, two.id], true)
  expect(news).toHaveBeenCalledTimes(4)
  test.library.putInCollection(best.id, [one.id], false)
  expect(idsOf(one.id)).toEqual([fails.id])

  await test.library.close()
  test.open()
  expect(test.library.collections()).toEqual([best, fails])
  expect(test.library.list({}).map((clip) => clip.collectionIds.length)).toEqual([2, 1])
})

it('never deletes clips together with a collection', async () => {
  const clip = await test.add('1.mp4')
  const { id } = test.library.createCollection('Best')
  test.library.putInCollection(id, [clip.id], true)
  const news = vi.fn()
  test.library.onUpserted(news)
  test.library.removeCollection(id)
  expect(test.library.collections()).toEqual([])
  expect(news).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: clip.id, collectionIds: [] }))
  expect(test.library.list({})).toHaveLength(1)
})

it('explains names that cannot be used', () => {
  const { id } = test.library.createCollection('Best')
  test.library.createCollection('Años')
  for (const name of ['', '   ', 'x'.repeat(61)]) expect(() => test.library.createCollection(name)).toThrow(code('invalid_name'))
  expect(() => test.library.createCollection(' bEST ')).toThrow(code('name_taken'))
  expect(() => test.library.renameCollection(id, 'años')).toThrow(code('name_taken'))
  expect(test.library.renameCollection(id, 'BEST ')).toMatchObject({ id, name: 'BEST' })
  // Without the tilde it is another word.
  expect(test.library.createCollection('Anos').name).toBe('Anos')
  expect(() => test.library.renameCollection('nope', 'x')).toThrow(code('not_found'))
  expect(() => test.library.removeCollection('nope')).toThrow(code('not_found'))
  expect(() => test.library.putInCollection('nope', [], true)).toThrow(code('not_found'))
})
