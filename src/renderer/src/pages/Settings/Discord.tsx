import { mainServer, openServers, placeName } from '@shared/discord'
import type { Clip, DiscordLimit } from '@shared/types'
import { ClipPicture } from '@/components/ClipPicture'
import { DiscordCard } from '@/components/DiscordCard'
import { Segmented, Switch } from '@/components/ui'
import { Mark } from '@/shell/Brand'
import { call } from '@/lib/api'
import { noAutomatic } from '@/lib/servers'
import { useApp } from '@/lib/store'
import { useData } from './data'
import { Panel, Setting, TokenField } from './parts'
import { MESSAGE_TOKENS, messageExample } from './tokens'

const Connection = () => <div className="set-item" data-setting="connection"><DiscordCard manage /></div>

function AutoUpload() {
  const { now: { settings }, change } = useData()
  const off = noAutomatic(useApp().discord)?.full
  return (
    <Setting id="autoUpload" off={off}>
      <Switch label="Upload new clips automatically" checked={!off && settings.autoUpload} onChange={(autoUpload) => change({ autoUpload })} />
    </Setting>
  )
}

function Pause() {
  const { now: { settings } } = useData()
  const { discord, uploads, attempt } = useApp()
  const off = noAutomatic(discord)?.full ?? (settings.autoUpload ? null : 'Uploads are off, so there is nothing to pause.')
  return (
    <Setting id="pause" off={off}>
      <Switch label="Pause for this session" checked={!off && uploads.paused} onChange={(paused) => void attempt(() => call('uploads:pause', paused))} />
    </Setting>
  )
}

function Shrink() {
  const { now: { settings }, change } = useData()
  return (
    <Setting id="shrinkToFit">
      <Switch label="Post a smaller copy when a clip is too big" checked={settings.shrinkToFit} onChange={(shrinkToFit) => change({ shrinkToFit })} />
    </Setting>
  )
}

const SAMPLE = { title: 'Triple kill on the bridge', app: 'Minecraft', createdAt: Date.now(), durationMs: 30_000 }
/** Posts are shown with the newest clip that has everything a message can name. */
function useSample(): Pick<Clip, 'title' | 'app' | 'createdAt' | 'durationMs'> & { clip: Clip | null } {
  const { clips } = useApp()
  const clip = clips.find(({ kind, app, fileMissing }) => kind === 'clip' && app && !fileMissing) ?? null
  return { ...(clip ?? SAMPLE), clip }
}

function Message() {
  const { now: { settings }, change } = useData()
  const sample = useSample()
  return (
    <Setting id="uploadMessage" wide>
      <TokenField label="Message with each clip" lines value={settings.uploadMessage} tokens={MESSAGE_TOKENS} maxLength={500} onChange={(uploadMessage) => change({ uploadMessage })}>
        {(pattern) => <p className="set-example"><span>{messageExample(pattern, sample) || 'Only the clip, without words.'}</span></p>}
      </TokenField>
    </Setting>
  )
}

function Boost() {
  const { now: { settings }, change } = useData()
  return (
    <Setting id="discordLimit" wide>
      <Segmented<DiscordLimit>
        label="Server boost level" value={settings.discordLimit} onChange={(discordLimit) => change({ discordLimit })}
        options={[{ value: 'standard', label: 'Not boosted, or not sure' }, { value: 'level2', label: 'Level 2' }, { value: 'level3', label: 'Level 3' }]}
      />
    </Setting>
  )
}

export const DISCORD = { connection: Connection, autoUpload: AutoUpload, pause: Pause, shrinkToFit: Shrink, uploadMessage: Message, discordLimit: Boost }

export function DiscordAside() {
  const { about, now: { settings } } = useData()
  const { discord, uploads } = useApp()
  const sample = useSample()
  if (!about.discordConfigured) return null
  const main = mainServer(discord)
  const state = !openServers(discord).length ? 'Clips stay on this computer until you can post in a server and choose to share.'
    : !settings.autoUpload || !main || main.problem ? 'New clips stay on this computer. You can upload any of them from the library.'
    : uploads.paused ? `Paused until you resume or reopen ${about.name}. Clips saved during the pause stay local.`
    : `New clips post to ${placeName(main)}. Recordings and screenshots stay local.`
  const message = messageExample(settings.uploadMessage, sample)
  return (
    <>
      <Panel title="Upload status">
        <p className="set-aside-text" role="status">{state}</p>
      </Panel>
      <Panel title="Post preview">
        <div className="set-post">
          <Mark size={30} />
          <div>
            <div className="set-post-name">{about.name}</div>
            {message && <p>{message}</p>}
            <p className="set-post-by">Clip by {discord?.name || 'you'}</p>
            {sample.clip ? <ClipPicture clip={sample.clip} /> : <div className="set-post-clip" />}
          </div>
        </div>
      </Panel>
    </>
  )
}
