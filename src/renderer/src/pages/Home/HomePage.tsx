import type { ReactNode } from 'react'
import { Info, Warning } from '@phosphor-icons/react'
import { shownScene } from '@shared/scenes'
import type { CaptureWarning } from '@shared/types'
import { Button } from '@/components/ui'
import { useCapture } from '@/components/useCapture'
import { useScenes } from '@/lib/live'
import { useApp } from '@/lib/store'
import { Facts, Destination } from './Facts'
import { type View } from './home'
import { InClips } from './InClips'
import { Latest } from './Latest'
import { LiveView, usePicture } from './LiveView'
import './home.css'

export function HomePage() {
  const capture = useCapture()
  const scenes = useScenes()
  const scene = scenes ? shownScene(scenes) : undefined
  const picture = usePicture(scene, capture.screen.blocked)
  return (
    <div className="home">
      <Alerts view={picture.view} />
      <div className="home-top">
        <LiveView picture={picture} scene={scene} capture={capture} />
        <div className="home-side">
          <Facts scenes={scenes} />
          <InClips scene={scene} quick={!!scenes?.quick} picture={picture} />
          <Destination />
        </div>
      </div>
      <Latest capture={capture} />
    </div>
  )
}

const WARNINGS: Record<CaptureWarning, { title: string; text: string; button: string; section: string }> = {
  disk_low: {
    title: 'Your disk is nearly full', text: 'Recording stops by itself when less than 1 GB is left. Delete some clips, or save them somewhere else.',
    button: 'Manage storage', section: 'storage',
  },
  struggling: {
    title: 'Your computer can’t keep up', text: 'Clips may stutter. Choose a lower quality, or close apps you are not using.',
    button: 'Change quality', section: 'quality',
  },
  mic_silent: {
    title: 'Your microphone is silent', text: 'No sound has come from it yet. Check that it is plugged in and not muted, or pick another one.',
    button: 'Check sound', section: 'sound',
  },
}

/** Everything that goes wrong while capturing goes on. What stops it altogether is said in place of the picture. */
function Alerts({ view }: { view: View }) {
  const { engine, go } = useApp()
  const said = view === 'crashed' || view === 'off'
  if (!engine.warnings.length && !engine.isFake && (!engine.error || said)) return null
  return (
    <div className="home-alerts">
      {engine.isFake && <Alert title="Test mode" info>Clips show a test picture, not your screen.</Alert>}
      {engine.error && !said && <Alert title="The recorder had a problem">{engine.error}</Alert>}
      {engine.warnings.map((warning) => {
        const { title, text, button, section } = WARNINGS[warning]
        return <Alert key={warning} title={title} action={<Button onClick={() => go('settings', section)}>{button}</Button>}>{text}</Alert>
      })}
    </div>
  )
}

function Alert({ title, info = false, action, children }: { title: string; info?: boolean; action?: ReactNode; children: ReactNode }) {
  const Sign = info ? Info : Warning
  return (
    <div className="home-alert" data-tone={info ? 'info' : 'warn'} role={info ? 'status' : 'alert'}>
      <Sign weight="fill" />
      <p><strong>{title}</strong> {children}</p>
      {action}
    </div>
  )
}
