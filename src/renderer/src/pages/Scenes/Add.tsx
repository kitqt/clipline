// What the two add buttons open: starting points for a scene, and kinds of layers.
import { useEffect, useState } from 'react'
import { AppWindow, CaretLeft, Coffee, FrameCorners, GameController, Monitor } from '@phosphor-icons/react'
import { PRIMARY_DISPLAY } from '@shared/constants'
import type { CaptureOptions, LayerKind, LayerSource } from '@shared/types'
import { IconButton } from '@/components/ui'
import { call } from '@/lib/api'
import { useApp } from '@/lib/store'
import { KIND_ICONS } from './icons'
import { KIND_LABELS, windowLabel, type Starter } from './model'
import { Choices, type Choice } from './parts'

const NOT_RUNNING = 'Needs the recorder to be running.'
const NO_WINDOWS = 'No other windows are open.'
const noWindow = (options: CaptureOptions | null): string | null => (!options ? NOT_RUNNING : options.windows.length === 0 ? NO_WINDOWS : null)

function Windows({ options, onBack, onChoose }: { options: CaptureOptions | null; onBack: () => void; onChoose: (windowId: string) => void }) {
  return (
    <>
      <header>
        <IconButton label="Back" icon={<CaretLeft />} onClick={onBack} />
        <h2>Which window?</h2>
      </header>
      <Choices
        choices={(options?.windows ?? []).map((window) => ({ key: window.id, icon: <AppWindow size={20} />, title: windowLabel(window), onChoose: () => onChoose(window.id) }))}
      />
    </>
  )
}

export function NewScene({ options, refresh, onAdd }: { options: CaptureOptions | null; refresh: () => void; onAdd: (starter: Starter) => void }) {
  const [choosingWindow, setChoosingWindow] = useState(false)
  useEffect(refresh, [refresh])
  // Asked straight away: picking a window for people could put something private into their clips.
  if (choosingWindow) return <Windows options={options} onBack={() => setChoosingWindow(false)} onChoose={(windowId) => onAdd({ kind: 'window', windowId })} />
  const blocked = noWindow(options)
  const camera = options && options.cameras.length === 0 ? ' No camera is connected yet.' : ''
  return (
    <>
      <header><h2>New scene</h2></header>
      <Choices
        choices={[
          { key: 'screen', icon: <Monitor size={20} />, title: 'Whole screen', about: 'Everything on your main display.', onChoose: () => onAdd({ kind: 'screen' }) },
          {
            key: 'game', icon: <GameController size={20} />, title: 'Game and webcam', onChoose: () => onAdd({ kind: 'game' }),
            about: `Your screen, with you in the corner.${camera}`,
          },
          { key: 'window', icon: <AppWindow size={20} />, title: 'Window only', about: blocked ?? 'One app, and nothing else on your screen.', disabled: blocked !== null, onChoose: () => setChoosingWindow(true) },
          { key: 'break', icon: <Coffee size={20} />, title: 'Be right back', about: 'A plain picture with a message, for breaks.', onChoose: () => onAdd({ kind: 'break' }) },
          { key: 'empty', icon: <FrameCorners size={20} />, title: 'Empty', about: 'Clips are black until you add a layer.', onChoose: () => onAdd({ kind: 'empty' }) },
        ]}
      />
    </>
  )
}

const KINDS: { kind: LayerKind; about: string }[] = [
  { kind: 'display', about: 'Everything on one of your displays.' },
  { kind: 'window', about: 'One app, and nothing else on your screen.' },
  { kind: 'game', about: 'Read from inside a full-screen game. Some anti-cheat blocks this; a display or window never touches the game.' },
  { kind: 'webcam', about: 'You, through a camera.' },
  { kind: 'image', about: 'A logo, frame or picture from a file.' },
  { kind: 'text', about: 'Words in any size and colour.' },
  { kind: 'color', about: 'A plain area, as a background or a bar.' },
]

/** Why a kind cannot be added right now, in place of its description. */
function unavailable(kind: LayerKind, options: CaptureOptions | null): string | null {
  if (kind === 'window') return noWindow(options)
  if (kind === 'webcam') return !options ? NOT_RUNNING : options.cameras.length === 0 ? 'No camera found. Plug one in first.' : null
  return null
}

export function NewLayer({ options, refresh, onAdd }: { options: CaptureOptions | null; refresh: () => void; onAdd: (source: LayerSource) => void }) {
  const { attempt } = useApp()
  const [choosingWindow, setChoosingWindow] = useState(false)
  useEffect(refresh, [refresh])
  if (choosingWindow) return <Windows options={options} onBack={() => setChoosingWindow(false)} onChoose={(windowId) => onAdd({ kind: 'window', windowId })} />

  const pick = async (kind: LayerKind): Promise<void> => {
    switch (kind) {
      case 'display': return onAdd({ kind, displayId: PRIMARY_DISPLAY })
      case 'window': return setChoosingWindow(true)
      case 'game': return onAdd({ kind, windowId: null })
      case 'webcam': return onAdd({ kind, deviceId: options!.cameras[0]!.id })
      case 'image': {
        const path = await attempt(() => call('scenes:chooseImage'))
        if (path) onAdd({ kind, path })
        return
      }
      case 'text': return onAdd({ kind, text: 'Your text', color: '#FFFFFF', fontSize: 120 })
      case 'color': return onAdd({ kind, color: '#23232B' })
    }
  }
  return (
    <>
      <header><h2>Add a layer</h2></header>
      <Choices
        choices={KINDS.filter(({ kind }) => kind !== 'game' || options?.gameCapture).map(({ kind, about }): Choice => {
          const Icon = KIND_ICONS[kind]
          const reason = unavailable(kind, options)
          return { key: kind, icon: <Icon size={20} />, title: KIND_LABELS[kind], about: reason ?? about, disabled: reason !== null, onChoose: () => void pick(kind) }
        })}
      />
    </>
  )
}
