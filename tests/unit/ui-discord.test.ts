import { describe, expect, it } from 'vitest'
import type { Clip, ClipUpload, DiscordConnection, DiscordServer } from '@shared/types'
import { checkedWords, likelyServer, needsNewYes, noAutomatic, problemWords, sureServer } from '@/lib/servers'

const friends: DiscordServer = { id: '1', name: 'Friends', channel: 'clips', channelUrl: null, problem: null }
const runners: DiscordServer = { ...friends, id: '2', name: 'Runners' }
const signedIn = (servers: DiscordServer[], mainId: string | null = '1', patch: Partial<DiscordConnection> = {}): DiscordConnection => ({ name: 'Robin', status: 'ok', connectedAt: 1, servers, mainId, ...patch })
const closed = (server: DiscordServer): DiscordServer => ({ ...server, problem: 'no_channel' })

describe('automatic uploads', () => {
  it('says what is missing, one thing at a time', () => {
    expect(noAutomatic(null)?.full).toContain('Sign in with Discord first.')
    expect(noAutomatic(signedIn([friends], '1', { status: 'revoked' }))?.full).toContain('again first')
    expect(noAutomatic(signedIn([], null, { status: 'moved' }))?.full).toContain('again first')
    expect(noAutomatic(signedIn([], null))?.full).toContain('needs the Clipline bot')
    expect(noAutomatic(signedIn([], null, { name: '' }))?.full).toContain('have to be looked up first')
    expect(noAutomatic(signedIn([friends, runners], null))?.full).toContain('Choose a main server first.')
    expect(noAutomatic(signedIn([closed(friends), closed(runners)], null))?.full).toContain('None of your servers takes clips right now.')
    expect(noAutomatic(signedIn([closed(friends)], null))?.full).toBe(problemWords('no_channel', 'Friends'))
    expect(noAutomatic(signedIn([closed(friends), runners]))?.full).toBe(problemWords('no_channel', 'Friends'))
    expect(noAutomatic(signedIn([friends, closed(runners)]))).toBeNull()
  })

  it('needs a new yes for another server or another person', () => {
    const before = signedIn([friends, runners])
    expect(needsNewYes(before, signedIn([friends, runners], '2'))).toBe(true)
    expect(needsNewYes(before, null)).toBe(true)
    expect(needsNewYes(null, before)).toBe(true)
    expect(needsNewYes(before, signedIn([friends, runners], '1', { connectedAt: 2 }))).toBe(true)
  })

  it('keeps the yes while nothing about it changes', () => {
    const before = signedIn([friends, runners])
    expect(needsNewYes(null, null)).toBe(false)
    expect(needsNewYes(before, signedIn([closed(friends)]))).toBe(false)
    expect(needsNewYes(before, signedIn([friends], '1', { status: 'revoked' }))).toBe(false)
    expect(needsNewYes(before, signedIn([friends, runners], '1', { name: 'Robin 2' }))).toBe(false)
  })
})

describe('checking the servers again', () => {
  it('always has an answer, also when nothing changed', () => {
    expect(checkedWords(signedIn([], null), signedIn([friends]))?.tone).toBe('success')
    expect(checkedWords(signedIn([], null, { name: '' }), signedIn([], null))?.tone).toBe('success')
    expect(checkedWords(signedIn([], null), signedIn([], null))?.message).toContain('Still no server')
    expect(checkedWords(signedIn([closed(friends)]), signedIn([closed(friends)]))?.message).toBe('Nothing has changed yet.')
    expect(checkedWords(signedIn([friends]), signedIn([friends]))?.message).toContain('as before')
  })
  it('leaves it to the page when the sign-in has ended', () => {
    expect(checkedWords(signedIn([friends]), signedIn([friends], '1', { status: 'revoked' }))).toBeNull()
    expect(checkedWords(signedIn([friends]), null)).toBeNull()
  })
})

describe('the server for a clip', () => {
  const clip = (upload: Partial<ClipUpload> = {}) => ({ upload: { state: 'none', server: null, ...upload } }) as Clip
  const toFriends = { id: '1', name: 'Friends' }

  it('is only clear when there is one', () => {
    expect(sureServer(clip(), signedIn([friends]))).toBe('1')
    expect(sureServer(clip(), signedIn([closed(friends), runners]))).toBe('2')
    expect(sureServer(clip(), signedIn([friends, runners]))).toBeNull()
    expect(sureServer(clip({ state: 'uploaded', server: toFriends }), signedIn([friends, runners]))).toBeNull()
    expect(sureServer(clip(), null)).toBeNull()
  })
  it('stays the same for an upload that did not finish', () => {
    for (const state of ['failed', 'queued', 'too_big'] as const) expect(sureServer(clip({ state, server: toFriends }), signedIn([friends, runners], '2'))).toBe('1')
    // "Try again" never means another server, and a smaller copy asks before it goes to one.
    expect(sureServer(clip({ state: 'failed', server: toFriends }), signedIn([closed(friends), runners]))).toBe('1')
    expect(sureServer(clip({ state: 'too_big', server: toFriends }), signedIn([closed(friends), runners]))).toBeNull()
  })
  it('starts with the main one when people are asked', () => {
    expect(likelyServer(signedIn([friends, runners], '2'))).toBe('2')
    expect(likelyServer(signedIn([friends, runners], null))).toBeNull()
    expect(likelyServer(signedIn([friends, runners, closed({ ...friends, id: '3' })], '3'))).toBeNull()
    expect(likelyServer(signedIn([closed(friends), runners]))).toBe('2')
  })
})
