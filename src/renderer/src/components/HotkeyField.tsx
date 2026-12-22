import { useEffect, useId, useRef, useState } from 'react'
import { X } from '@phosphor-icons/react'
import type { Hotkeys, Settings } from '@shared/types'
import { call } from '@/lib/api'
import { useApp } from '@/lib/store'
import { heldModifiers, needsFnKey, readHotkey, sameHotkey, type KeyLayout } from '@/pages/Settings/accelerator'
import { IconButton, KeyCaps } from './ui'
import './HotkeyField.css'

const USES: Record<keyof Hotkeys, string> = {
  saveClip: 'saving a clip',
  saveShortClip: 'saving a short clip',
  toggleRecording: 'starting and stopping a recording',
  addMarker: 'marking a moment',
  screenshot: 'taking a screenshot',
  toggleClipping: 'turning clipping on and off',
  toggleMic: 'turning your microphone on and off',
  toggleAutoUpload: 'turning uploads on and off',
}

/** Shows a shortcut; click it, then press new keys. Changes are reported only once the keys are usable. */
export function HotkeyField({ value, onChange, allowEmpty = false, label }: { value: string | null; onChange: (value: string | null) => void; allowEmpty?: boolean; label: string }) {
  const { info, settings } = useApp()
  const helpId = useId()
  const [listening, setListening] = useState(false)
  const [held, setHeld] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const latest = useRef({ value, onChange, settings })
  latest.current = { value, onChange, settings }

  const stop = (): void => {
    setListening(false)
    setHeld('')
    setProblem(null)
  }

  useEffect(() => {
    if (!listening) return
    let open = true
    let checking = false
    let layout: KeyLayout | null = null
    void readLayout().then((found) => (layout = found))
    // Otherwise the system would run a current shortcut instead of passing its keys on to this field.
    void pauseHotkeys(true)
    let paused = true
    const resume = async (): Promise<void> => {
      if (!paused) return
      paused = false
      await pauseHotkeys(false)
    }

    const accept = async (accelerator: string): Promise<void> => {
      const { value: current, settings: now } = latest.current
      if (current && sameHotkey(current, accelerator, info.platform)) return stop()
      checking = true
      const reason = await findConflict(accelerator, now, info.platform)
      checking = false
      if (!open) return
      if (reason) return setProblem(reason)
      checking = true
      await resume()
      stop()
      latest.current.onChange(accelerator)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      const plain = !event.ctrlKey && !event.altKey && !event.metaKey
      if (event.code === 'Tab' && plain) return stop()
      event.preventDefault()
      event.stopPropagation()
      if (event.code === 'Escape') return stop()
      if (event.repeat || checking) return
      const reading = readHotkey(
        {
          code: event.code, keyCode: event.keyCode, ctrlKey: event.ctrlKey, altKey: event.altKey,
          shiftKey: event.shiftKey, metaKey: event.metaKey, altGraph: event.getModifierState('AltGraph'),
        },
        info.platform,
        layout,
      )
      if (reading.state === 'waiting') {
        setHeld(reading.held)
        setProblem(null)
      } else if (reading.state === 'refused') setProblem(reading.reason)
      else void accept(reading.accelerator)
    }
    const onKeyUp = (event: KeyboardEvent): void => {
      event.stopPropagation()
      setHeld(heldModifiers(event, info.platform === 'darwin').join('+'))
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('blur', stop)
    return () => {
      open = false
      void resume()
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', stop)
    }
  }, [listening, info.platform])

  const help = problem ?? (listening ? 'Press the keys together. Esc cancels.' : value && needsFnKey(value, info.platform) ? 'On most Mac keyboards, hold fn as well.' : null)
  return (
    <div className="hotkey">
      <div className="hotkey-line">
        <button
          type="button"
          className="hotkey-keys"
          data-listening={listening}
          data-empty={!value || undefined}
          aria-label={listening ? `${label}: press the new keys` : `${label}: ${value ? value.replaceAll('+', ' ') : 'no shortcut'}. Change`}
          aria-describedby={helpId}
          onClick={() => setListening(true)}
          onBlur={stop}
        >
          {listening ? held ? <KeyCaps accelerator={held} /> : 'Press new keys' : value ? <KeyCaps accelerator={value} /> : 'Add shortcut'}
        </button>
        {allowEmpty && value && !listening && <IconButton label="Remove shortcut" icon={<X />} onClick={() => onChange(null)} />}
      </div>
      <p className="hotkey-help" id={helpId} data-problem={!!problem} role="status">
        {help}
      </p>
    </div>
  )
}

/** A failure here must not stop anyone from choosing keys. */
const pauseHotkeys = (paused: boolean): Promise<void> => call('hotkeys:pause', paused).catch(() => undefined)

/** Only Chromium has this, and only its own types are missing. Without it a US layout is assumed. */
async function readLayout(): Promise<KeyLayout | null> {
  const { keyboard } = navigator as { keyboard?: { getLayoutMap?: () => Promise<KeyLayout> } }
  return (await keyboard?.getLayoutMap?.().catch(() => null)) ?? null
}

async function findConflict(accelerator: string, settings: Settings, platform: Parameters<typeof sameHotkey>[2]): Promise<string | null> {
  const same = (other: string | null): boolean => !!other && sameHotkey(other, accelerator, platform)
  const own = (Object.keys(USES) as (keyof Hotkeys)[]).find((name) => same(settings.hotkeys[name]))
  if (own) return `You already use this for ${USES[own]}. Choose different keys.`
  try {
    const scene = (await call('scenes:get')).scenes.find(({ hotkey }) => same(hotkey))
    if (scene) return `You already use this for the scene “${scene.name}”. Choose different keys.`
    const { ok, reason } = await call('hotkeys:check', accelerator)
    return ok ? null : (reason ?? 'This shortcut can’t be used. Choose different keys.')
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}
