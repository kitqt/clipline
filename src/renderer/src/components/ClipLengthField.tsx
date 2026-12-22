import { useEffect, useState } from 'react'
import { CLIP_LENGTHS_SEC, MAX_CLIP_SEC, MIN_CLIP_SEC } from '@shared/constants'
import { lengthInWords } from '@/lib/format'
import { useApp } from '@/lib/store'
import { describeLength, memoryWords } from '@/pages/Home/home'
import { Ruler } from './Ruler'
import { Segmented } from './ui'
import './ClipLengthField.css'

const LONGEST = CLIP_LENGTHS_SEC[CLIP_LENGTHS_SEC.length - 1]!
const OTHER = 0
const isUsual = (seconds: number): boolean => CLIP_LENGTHS_SEC.some((usual) => usual === seconds)

/** How much a clip keeps: the usual lengths or any other, a stretch of time with that part marked, and how it will look. */
export function ClipLengthField({ value, onChange }: { value: number; onChange: (seconds: number) => void }) {
  const { settings, info } = useApp()
  const [other, setOther] = useState(!isUsual(value))
  const { tone, text } = describeLength(settings, value)
  const tooMuch = memoryWords(settings, value, info.memoryBytes)
  return (
    <div className="length">
      <div className="length-pick">
        <Segmented
          label="Clip length" value={other ? OTHER : value}
          options={[...CLIP_LENGTHS_SEC.map((seconds) => ({ value: seconds as number, label: lengthInWords(seconds * 1000) })), { value: OTHER, label: 'Other' }]}
          onChange={(seconds) => {
            setOther(seconds === OTHER)
            if (seconds !== OTHER) onChange(seconds)
          }}
        />
        {other && <Seconds value={value} onChange={onChange} />}
      </div>
      <div className="length-ruler" aria-hidden="true">
        <Ruler totalSec={Math.max(LONGEST, value)} heldSec={value} text={`Keeps ${lengthInWords(value * 1000)}`} end="You press the shortcut" />
      </div>
      <p className="length-look" data-tone={tone} role="status">{text}</p>
      {tooMuch && <p className="length-look" data-tone="poor">{tooMuch}</p>}
    </div>
  )
}

/** Changes count once the person presses Enter or moves on, because every change restarts what is being kept. */
function Seconds({ value, onChange }: { value: number; onChange: (seconds: number) => void }) {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  const save = (): void => {
    const typed = Math.round(Number(text))
    const seconds = typed > 0 ? Math.min(MAX_CLIP_SEC, Math.max(MIN_CLIP_SEC, typed)) : value
    setText(String(seconds))
    if (seconds !== value) onChange(seconds)
  }
  return (
    <label className="length-other">
      <input
        className="input" type="number" aria-label="Clip length in seconds" min={MIN_CLIP_SEC} max={MAX_CLIP_SEC} value={text}
        onChange={(event) => setText(event.target.value)} onBlur={save} onKeyDown={(event) => event.key === 'Enter' && save()}
      />
      seconds, up to {MAX_CLIP_SEC}
    </label>
  )
}
