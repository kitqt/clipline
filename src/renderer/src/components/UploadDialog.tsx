import { useState } from 'react'
import { openServers, placeName } from '@shared/discord'
import type { Clip } from '@shared/types'
import { canUpload } from '@/lib/discordStatus'
import { formatSize } from '@/lib/format'
import { likelyServer } from '@/lib/servers'
import { useApp } from '@/lib/store'
import { ClipSummary } from './ClipSummary'
import { ServerList } from './ServerList'
import { Button, Dialog } from './ui'

/**
 * Asks before several clips are posted at once, because other people see them right away, and which server they go to.
 * `only` is for one clip whose button was pressed: just the server is asked, and nothing is left out.
 */
export function UploadDialog({ clips, only, limitBytes, onUpload, onClose }: {
  clips: Clip[]
  only?: 'upload' | 'shrink'
  limitBytes: number
  onUpload: (clips: Clip[], serverId: string | undefined) => void
  onClose: () => void
}) {
  const { discord } = useApp()
  const servers = openServers(discord)
  const [serverId, setServerId] = useState(() => likelyServer(discord))
  const server = servers.find(({ id }) => id === serverId)
  const ready = only ? clips : clips.filter((clip) => canUpload(clip, limitBytes))
  const left = clips.length - ready.length
  const name = only ? (only === 'shrink' ? 'Post smaller copy' : 'Post clip') : ready.length === 1 ? 'Post 1 clip' : `Post ${ready.length.toLocaleString()} clips`
  return (
    <Dialog
      title={ready.length ? `${name} to Discord?` : 'Nothing to post'}
      onClose={onClose}
      actions={
        ready.length ? (
          <>
            <Button data-autofocus={only ? undefined : ''} onClick={onClose}>Cancel</Button>
            <Button tone="primary" data-autofocus={only && server ? '' : undefined} disabled={!server} onClick={() => { onUpload(ready, server?.id); onClose() }}>{name}</Button>
          </>
        ) : <Button data-autofocus="" onClick={onClose}>Close</Button>
      }
    >
      {ready.length > 0 && <ClipSummary clips={ready} />}
      {ready.length > 0 && servers.length > 1 && <ServerList label="Post in" servers={servers} value={serverId} onChange={setServerId} />}
      {ready.length > 0 && (
        <p>
          {server ? <>Everyone in <strong>{placeName(server)}</strong> can see {ready.length === 1 ? 'it' : 'them'}.</> : 'Choose a server first.'}
          {ready.length > 1 && ' They are posted one after the other.'}
        </p>
      )}
      {left > 0 && (
        <p>
          {ready.length ? `${left.toLocaleString()} of your choice ${left === 1 ? 'is' : 'are'} left out: ` : 'None of these can be posted: '}
          already posted or waiting, over the limit of {formatSize(limitBytes)}, or without a file.
        </p>
      )}
    </Dialog>
  )
}
