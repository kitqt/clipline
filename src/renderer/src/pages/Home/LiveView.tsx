// The large picture of what is being recorded. Whatever stops it from working is said in its place, with the one button that helps.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { CircleNotch, Eye, EyeSlash, Flask, PauseCircle, Power, Stack, WarningOctagon, type Icon } from '@phosphor-icons/react'
import type { Scene } from '@shared/types'
import { Button, IconButton } from '@/components/ui'
import type { useCapture } from '@/components/useCapture'
import { call } from '@/lib/api'
import { useAway } from '@/lib/away'
import { usePreview } from '@/lib/preview'
import { useApp } from '@/lib/store'
import { lastWords, viewOf, type View } from './home'
import { SceneMap } from './SceneMap'
import { Timeline } from './Timeline'

const HIDDEN_KEY = 'home.pictureHidden'

export interface Picture {
  view: View
  hidden: boolean
  hide: (hidden: boolean) => void
  onFail: () => void
  retry: () => void
}

/** What the picture shows, and the switch that turns it off. That choice is remembered. */
export function usePicture(scene: Scene | undefined, blocked: boolean): Picture {
  const { engine } = useApp()
  const [hidden, setHidden] = useState(() => localStorage.getItem(HIDDEN_KEY) === '1')
  const [failed, setFailed] = useState(false)
  const away = useAway()
  useEffect(() => setFailed(false), [engine.state])
  return {
    view: viewOf(engine, { blocked, scene, hidden, failed, away }),
    hidden,
    hide: (next) => {
      localStorage.setItem(HIDDEN_KEY, next ? '1' : '0')
      setHidden(next)
    },
    onFail: useCallback(() => setFailed(true), []),
    retry: () => setFailed(false),
  }
}

export function LiveView({ picture, scene, capture }: { picture: Picture; scene: Scene | undefined; capture: ReturnType<typeof useCapture> }) {
  const stage = useRef<HTMLDivElement>(null)
  const live = picture.view === 'live'
  const { engine } = useApp()
  usePreview(stage, live, picture.onFail)
  return (
    <section className="home-view" aria-label="What is being recorded">
      <header className="live-heading">
        <h1>{engine.recording ? 'Recording' : 'Live preview'}</h1>
        {live && <i data-recording={engine.recording || undefined} />}
        <span className="bar-space" />
        <IconButton label={picture.hidden ? 'Show preview' : 'Hide preview to save power'} aria-pressed={picture.hidden}
          disabled={!live && !picture.hidden && picture.view !== 'paused'} icon={picture.hidden ? <EyeSlash /> : <Eye />} onClick={() => picture.hide(!picture.hidden)} />
      </header>
      <div className="home-well">
        <div className="home-stage" ref={stage} data-view={picture.view}>
          {live ? scene && <SceneMap layers={scene.layers} /> : <Instead picture={picture} capture={capture} />}
        </div>
      </div>
      <Timeline />
    </section>
  )
}

function Instead({ picture: { view, hide, retry }, capture }: { picture: Picture; capture: ReturnType<typeof useCapture> }) {
  const { info, settings, engine, attempt, go } = useApp()
  const { screen, canSwitch, setClipping } = capture
  switch (view) {
    case 'missing':
      return (
        <Message Sign={WarningOctagon} tone="bad" title="The recorder is missing">
          This copy of {info.name} cannot capture your screen. Installing it again should fix that. Your clips and settings are kept.
        </Message>
      )
    case 'crashed':
      return (
        <Message
          Sign={WarningOctagon} tone="bad" title="The recorder is not running"
          action={<Button tone="primary" size="l" onClick={() => void attempt(() => call('engine:restart'))}>Start it again</Button>}
        >
          {engine.error ?? 'Clips cannot be saved until it runs again.'}
        </Message>
      )
    case 'no_screen':
      return (
        <Message
          Sign={EyeSlash} tone="warn" title={`${info.name} can’t see your screen yet`}
          action={
            <Button tone="primary" size="l" disabled={screen.asking} onClick={screen.denied ? screen.openSettings : screen.request}>
              {screen.denied ? 'Open System Settings' : screen.asking ? 'Waiting for your answer' : 'Allow screen recording'}
            </Button>
          }
        >
          {screen.denied
            ? `Use this button, then turn on ${info.name} in the list, even if you did so before. Then quit ${info.name} and open it again.`
            : 'Your Mac asks before any app can record your screen.'}
        </Message>
      )
    case 'starting':
      return <Message Sign={CircleNotch} title="Starting the recorder">This takes a few seconds.</Message>
    case 'off':
      return (
        <Message
          Sign={Power} title="Nothing is being recorded"
          action={<Button tone="primary" size="l" disabled={!canSwitch} onClick={() => setClipping(true)}>Turn on clipping</Button>}
        >
          {engine.error ?? `Turn on clipping to have ${lastWords(settings.clipLengthSec)} of your screen ready to save.`}
        </Message>
      )
    case 'test':
      return <Message Sign={Flask} title="Test mode">Clips show a test picture, not your screen.</Message>
    case 'empty':
      return (
        <Message Sign={Stack} tone="warn" title="Your clips would be black" action={<Button tone="primary" size="l" onClick={() => go('scenes')}>Open scenes</Button>}>
          Nothing in this scene is visible. Show or add something in Scenes.
        </Message>
      )
    case 'hidden':
      return (
        <Message Sign={EyeSlash} title="The live picture is hidden" action={<Button icon={<Eye />} onClick={() => hide(false)}>Show it</Button>}>
          That saves some power. Clips are saved as usual.
        </Message>
      )
    case 'failed':
      return (
        <Message Sign={EyeSlash} title="The live picture could not be shown" action={<Button onClick={retry}>Try again</Button>}>
          Everything else still works, and clips are saved as usual.
        </Message>
      )
    case 'paused':
      return (
        <Message Sign={PauseCircle} title="The live picture is paused">
          It takes a break while you use another app, so your game has more to work with. Clips are saved as usual.
        </Message>
      )
    case 'live':
      return null
  }
}

function Message({ Sign, title, tone, children, action }: { Sign: Icon; title: string; tone?: 'warn' | 'bad'; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="home-message" data-tone={tone} role={tone ? 'alert' : 'status'}>
      <Sign size={24} weight={tone ? 'fill' : 'regular'} />
      <h2>{title}</h2>
      <p>{children}</p>
      {action}
    </div>
  )
}
