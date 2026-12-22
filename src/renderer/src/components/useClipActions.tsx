// Everything that can be done to clips, and the menu that offers it. The library, the player and Home share this.
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import {
  ArrowClockwise, ArrowSquareOut, ClipboardText, CloudArrowUp, Copy, DiscordLogo, FilmStrip, FolderOpen, FolderSimplePlus, GearSix, PencilSimple, Play,
  Resize, Scissors, Star, Trash, XCircle,
} from '@phosphor-icons/react'
import { DISCORD_LIMIT_BYTES } from '@shared/constants'
import { openServers } from '@shared/discord'
import type { UploadOptions } from '@shared/ipc'
import type { Clip } from '@shared/types'
import { call } from '@/lib/api'
import { ACTION_LABELS, discordStatus, type StatusAction } from '@/lib/discordStatus'
import { placeNames } from '@/lib/format'
import { sureServer } from '@/lib/servers'
import { useApp } from '@/lib/store'
import { CollectionPicker } from './CollectionPicker'
import type { MenuEntry } from './Menu'
import { UploadDialog } from './UploadDialog'
import { useServerSetup } from './useServerSetup'

const DISCORD_ICONS: Partial<Record<StatusAction, ReactNode>> = {
  shrink: <Resize />, trimToFit: <Scissors />, open: <DiscordLogo />, connect: <DiscordLogo />, reconnect: <DiscordLogo />, cancel: <XCircle />,
  check: <ArrowClockwise />, setUp: <GearSix />,
}
/** These need to know which server, so with several to choose from they ask */
const ASKING: StatusAction[] = ['upload', 'uploadNow', 'again', 'retry', 'shrink']

/** Clips that wait for an answer to "which server?" */
interface Posting {
  clips: Clip[]
  /** One clip, whose button was pressed */
  only?: 'upload' | 'shrink'
  message?: string
}

export interface MenuOptions {
  /** Left out where the name cannot be typed in place */
  onRename?: () => void
  /** Runs after the clips are gone */
  onDeleted?: () => void
  /** The clip is already open, so "Play" makes no sense */
  open?: boolean
}

export function useClipActions() {
  const { attempt, toast, go, openClip, openSignIn, deleteClips, discord, settings, info } = useApp()
  const { check } = useServerSetup()
  const [picking, setPicking] = useState<Clip[] | null>(null)
  const [posting, setPosting] = useState<Posting | null>(null)
  const limitBytes = DISCORD_LIMIT_BYTES[settings.discordLimit]

  const actions = useMemo(() => {
    const send = {
      upload: (clip: Clip, options?: UploadOptions) => void attempt(() => call('uploads:enqueue', clip.id, options)),
      shrink: (clip: Clip, options?: UploadOptions) => {
        toast({ tone: 'info', message: 'Making a smaller copy. It uploads as soon as it is ready.' })
        void attempt(() => call('uploads:shrink', clip.id, options?.serverId))
      },
    }
    const to = (only: 'upload' | 'shrink') => (clip: Clip, options: UploadOptions = {}): void => {
      const serverId = options.serverId ?? sureServer(clip, discord) ?? undefined
      if (!serverId && openServers(discord).length) setPosting({ clips: [clip], only, message: options.message })
      else send[only](clip, { ...options, serverId })
    }
    const upload = to('upload')
    const edit = (clip: Clip): void => openClip(clip.id, 'edit')
    const settle = (): void => go('settings', 'discord')
    const onDiscord: Record<StatusAction, (clip: Clip, options?: UploadOptions) => void> = {
      upload, uploadNow: upload, again: upload, retry: upload, shrink: to('shrink'),
      elsewhere: (clip, options) => setPosting({ clips: [clip], only: 'upload', message: options?.message }),
      cancel: (clip) => void attempt(() => call('uploads:cancel', clip.id)),
      open: (clip) => void attempt(() => call('uploads:openMessage', clip.id)),
      connect: openSignIn, reconnect: openSignIn, check: () => void check(), setUp: settle, changeLimit: settle,
      trimToFit: edit,
    }
    const names = placeNames(info.platform)
    return {
      onDiscord,
      send,
      edit,
      favourite: (clips: Clip[], on: boolean) => void attempt(() => call('library:setFavourite', clips.map(({ id }) => id), on)),
      rename: (clip: Clip, title: string) => void attempt(() => call('library:rename', clip.id, title)),
      showInFolder: (clip: Clip) => void attempt(() => call('library:showInFolder', clip.id)),
      openFile: (clip: Clip) => void attempt(() => call('library:openFile', clip.id)),
      copy: (clips: Clip[]) =>
        void attempt(async () => {
          await call('library:copyFiles', clips.map(({ id }) => id))
          toast({ tone: 'success', message: `${clips.length === 1 ? 'File' : `${clips.length} files`} copied. Paste ${clips.length === 1 ? 'it' : 'them'} into a chat or a folder.` })
        }),
      locate: (clip: Clip) => void attempt(() => call('library:locate', clip.id)),
      combine: (clips: Clip[]) =>
        void attempt(async () => {
          toast({ tone: 'info', message: `Joining ${clips.length} clips. The new one appears in the library when it is ready.` })
          // Oldest first, so it plays in the order things happened.
          const made = await call('edit:combine', crypto.randomUUID(), [...clips].sort((a, b) => a.createdAt - b.createdAt).map(({ id }) => id))
          toast({ tone: 'success', message: 'Your clips are joined.', clipId: made.id })
        }),
      collect: setPicking,
      /** Several at once, after asking */
      post: (clips: Clip[]) => setPosting({ clips }),
      remove: deleteClips,
      names,
    }
  }, [attempt, toast, go, openClip, openSignIn, check, deleteClips, discord, info.platform])

  /** What a right-click on one or several clips offers */
  const menuFor = useCallback(
    (clips: Clip[], { onRename, onDeleted, open }: MenuOptions = {}): MenuEntry[] => {
      const [clip] = clips
      if (!clip) return []
      const here = clips.filter((item) => !item.fileMissing)
      const remove: MenuEntry = { label: here.length ? 'Delete' : 'Remove from library', icon: <Trash />, danger: true, onSelect: () => actions.remove(clips, onDeleted) }
      const starred = clips.every((item) => item.favourite)
      const favourite: MenuEntry = { label: starred ? 'Remove from favourites' : 'Add to favourites', icon: <Star weight={starred ? 'fill' : 'regular'} />, onSelect: () => actions.favourite(clips, !starred) }
      const collect: MenuEntry = { label: 'Add to collection…', icon: <FolderSimplePlus />, onSelect: () => actions.collect(clips) }
      if (clips.length > 1) {
        const videos = here.filter((item) => item.kind !== 'screenshot')
        return [
          favourite, collect,
          openServers(discord).length > 0 && here.length > 0 && { label: 'Upload to Discord…', icon: <CloudArrowUp />, onSelect: () => actions.post(here) },
          here.length > 0 && { label: `Copy ${here.length} files`, icon: <Copy />, onSelect: () => actions.copy(here) },
          videos.length > 1 && { label: `Join ${videos.length} into one video`, icon: <FilmStrip />, onSelect: () => actions.combine(videos) },
          'line', remove,
        ]
      }
      const status = discordStatus(clip, { discord, limitBytes, autoUpload: settings.autoUpload, now: Date.now() })
      const asks = openServers(discord).length > 1 && !sureServer(clip, discord)
      const forDiscord = status.actions.filter((action) => action !== 'changeLimit').map((action): MenuEntry => ({
        label: `${ACTION_LABELS[action]}${action === 'elsewhere' || (asks && ASKING.includes(action)) ? '…' : ''}`, icon: DISCORD_ICONS[action] ?? <CloudArrowUp />, onSelect: () => actions.onDiscord[action](clip),
      }))
      const rename = onRename && { label: 'Rename', icon: <PencilSimple />, hint: 'F2', onSelect: onRename }
      if (clip.fileMissing) return [{ label: 'Find the file…', icon: <FolderOpen />, onSelect: () => actions.locate(clip) }, rename ?? null, 'line', remove]
      return [
        !open && { label: clip.kind === 'screenshot' ? 'Open' : 'Play', icon: <Play />, onSelect: () => openClip(clip.id) },
        clip.kind !== 'screenshot' && { label: 'Edit', icon: <Scissors />, onSelect: () => actions.edit(clip) },
        'line', ...forDiscord, forDiscord.length > 0 && 'line',
        rename ?? null, favourite, collect, 'line',
        { label: 'Copy file', icon: <ClipboardText />, onSelect: () => actions.copy([clip]) },
        { label: actions.names.show, icon: <FolderOpen />, onSelect: () => actions.showInFolder(clip) },
        { label: 'Open in another app', icon: <ArrowSquareOut />, onSelect: () => actions.openFile(clip) },
        'line', remove,
      ]
    },
    [actions, discord, limitBytes, settings.autoUpload, openClip],
  )
  return {
    ...actions,
    menuFor,
    limitBytes,
    /** Put this somewhere in the page: the questions the actions ask */
    dialogs: (
      <>
        {picking && <CollectionPicker clips={picking} onClose={() => setPicking(null)} />}
        {posting && (
          <UploadDialog
            clips={posting.clips} only={posting.only} limitBytes={limitBytes} onClose={() => setPosting(null)}
            onUpload={(clips, serverId) => {
              if (posting.only) actions.send[posting.only](clips[0]!, { serverId, message: posting.message })
              else void attempt(async () => { for (const { id } of clips) await call('uploads:enqueue', id, { serverId }) })
            }}
          />
        )}
      </>
    ),
  }
}

export type ClipActions = ReturnType<typeof useClipActions>
