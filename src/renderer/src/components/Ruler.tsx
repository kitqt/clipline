import { useLayoutEffect, useRef, useState } from 'react'
import './Ruler.css'

const HEIGHT = 32
/** Closest two marks may get, in pixels */
const TIGHTEST = 6
const STEPS_SEC = [0.1, 0.25, 0.5, 1, 2, 5]

/** A stretch of time that ends now, with the part that a clip keeps lit up. `flashKey` flashes that part once each time it changes. */
export function Ruler({ totalSec, heldSec, text, end = 'Now', flashKey }: {
  totalSec: number
  heldSec: number
  /** Written on the lit part */
  text: string | null
  end?: string
  flashKey?: string | null
}) {
  const [rail, width] = useWidth()
  const [words, wordsWidth] = useWidth<HTMLSpanElement>()
  const heldPx = snap((heldSec / totalSec) * width)
  const labelEvery = totalSec <= 15 ? 5 : totalSec <= 60 ? 10 : totalSec <= 180 ? 30 : totalSec <= 360 ? 60 : 120
  const toEdge = (sec: number): number => (sec / totalSec) * width
  const labels = Array.from({ length: Math.ceil(totalSec / labelEvery) - 1 }, (_, i) => (i + 1) * labelEvery)
    .filter((sec) => toEdge(sec) > roomFor(end) && width - toEdge(sec) > roomFor(`${seconds(totalSec)} ago`))
  const marks = <Marks totalSec={totalSec} labelEvery={labelEvery} width={width} />
  const inside = heldPx >= wordsWidth + 18
  return (
    <div className="ruler">
      <div className="ruler-rail" ref={rail}>
        {marks}
        <div className="ruler-held" style={{ width: heldPx }} hidden={heldPx === 0}>
          {marks}
          {flashKey && <span className="ruler-flash" key={flashKey} />}
        </div>
        <span className="ruler-text" ref={words} data-idle={heldPx === 0 || undefined} style={inside ? { left: width - heldPx + 10 } : { right: heldPx + 8 }}>
          {text}
        </span>
      </div>
      <div className="ruler-scale" aria-hidden="true">
        <span>{seconds(totalSec)} ago</span>
        {labels.map((sec) => (
          <span key={sec} data-mid="" style={{ left: `${100 - (sec / totalSec) * 100}%` }}>
            {seconds(sec)}
          </span>
        ))}
        <span data-end="">{end}</span>
      </div>
    </div>
  )
}

/** Enough for the words at an end of the scale and half a label, so that they never touch */
const roomFor = (words: string): number => words.length * 6 + 28
const seconds = (sec: number): string => (sec >= 60 && sec % 60 === 0 ? `${sec / 60} min` : `${sec} s`)

/** One mark per step, taller at each label. Positions are whole device pixels so every mark is equally sharp. */
function Marks({ totalSec, labelEvery, width }: { totalSec: number; labelEvery: number; width: number }) {
  if (!width) return null
  const step = STEPS_SEC.find((sec) => (width * sec) / totalSec >= TIGHTEST) ?? 10
  let path = ''
  for (let i = 1; i * step < totalSec; i++) {
    const tall = Number.isInteger((i * step) / labelEvery)
    path += `M${snap(width - (i * step * width) / totalSec) + 0.5} ${HEIGHT}v-${tall ? 9 : 5}`
  }
  return (
    <svg className="ruler-marks" width={width} height={HEIGHT} aria-hidden="true">
      <path d={path} />
    </svg>
  )
}

const snap = (px: number): number => Math.round(px * devicePixelRatio) / devicePixelRatio

function useWidth<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const measure = (): void => setWidth(ref.current!.offsetWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}
