// Small facts about clips that both sides need.
import type { Clip } from './types'

export type TrackKind = 'all' | 'system' | 'mic'

/** What each sound track of a file made by this app holds. Imported files can hold anything. */
export function trackNames({ kind, audioTracks }: Pick<Clip, 'kind' | 'audioTracks'>): TrackKind[] {
  if (audioTracks === 3 && kind !== 'import') return ['all', 'system', 'mic']
  return audioTracks > 0 ? ['all'] : []
}

/** Clean-up never touches these. */
export const isProtected = ({ favourite, collectionIds }: Pick<Clip, 'favourite' | 'collectionIds'>): boolean => favourite || collectionIds.length > 0

/** The bundled video tool cannot read HEVC, so such clips can be cut but not changed in any other way. */
export const canEditPicture = ({ codec, kind }: Pick<Clip, 'codec' | 'kind'>): boolean => kind !== 'screenshot' && codec !== 'hevc'
