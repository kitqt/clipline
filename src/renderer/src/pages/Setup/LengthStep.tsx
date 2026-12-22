import { CLIP_LENGTHS_SEC } from '@shared/constants'
import { Ruler } from '@/components/Ruler'
import { lengthInWords } from '@/lib/format'
import { useApp } from '@/lib/store'
import { describeLength, lengthHint } from '../Home/home'
import { Step, type StepNav } from './Step'

const LONGEST = CLIP_LENGTHS_SEC[CLIP_LENGTHS_SEC.length - 1]!

export function LengthStep({ nav }: { nav: StepNav }) {
  const { settings, updateSettings } = useApp()
  const { clipLengthSec } = settings
  const { tone, text } = describeLength(settings, clipLengthSec)
  return (
    <Step
      nav={nav} title="How much should a clip keep?"
      intro={<p>When you press the shortcut, this much of what just happened is saved. Most moments fit in 30 seconds. Longer clips look softer, because Discord only takes small files.</p>}
    >
      <div className="setup-lengths" role="radiogroup" aria-label="Clip length">
        {CLIP_LENGTHS_SEC.map((seconds) => (
          <label key={seconds} className="setup-option" data-picked={seconds === clipLengthSec || undefined}>
            <span className="setup-option-text">
              <strong>{lengthInWords(seconds * 1000)}</strong>
              <span>{lengthHint(settings, seconds)}</span>
            </span>
            <input type="radio" name="length" checked={seconds === clipLengthSec} onChange={() => void updateSettings({ clipLengthSec: seconds })} />
          </label>
        ))}
      </div>
      <section className="setup-panel setup-panel-tall">
        <div aria-hidden="true">
          <Ruler totalSec={Math.max(LONGEST, clipLengthSec)} heldSec={clipLengthSec} text={`Keeps ${lengthInWords(clipLengthSec * 1000)}`} end="You press the shortcut" />
        </div>
        <p className="setup-look-words" data-tone={tone} role="status">{text}</p>
      </section>
    </Step>
  )
}
