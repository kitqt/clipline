import { useEffect, useLayoutEffect, useRef, useState } from 'react'

const WAIT_MS = 450
const GAP = 8

/**
 * One tooltip for the whole app: any element with `data-tip="..."` gets it, for the pointer and for the keyboard.
 * Like everywhere else, it takes a moment to appear, and none once another one was just showing.
 */
export function Tooltips() {
  const [tip, setTip] = useState<{ text: string; at: DOMRect } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let current: Element | null = null
    let hiddenAt = -Infinity
    const hide = (): void => {
      clearTimeout(timer)
      if (current) hiddenAt = performance.now()
      current = null
      setTip(null)
    }
    const show = (event: Event): void => {
      const element = event.target instanceof Element ? event.target.closest('[data-tip]') : null
      if (element === current) return
      hide()
      if (!element || (event.type === 'focusin' && !element.matches(':focus-visible'))) return
      const wait = performance.now() - hiddenAt < 300 ? 0 : WAIT_MS
      timer = setTimeout(() => {
        const text = element.getAttribute('data-tip')
        // A button that shows its words needs no hint with the same words.
        if (!text || !element.isConnected || (element as HTMLElement).innerText?.trim() === text) return
        current = element
        setTip({ text, at: element.getBoundingClientRect() })
      }, wait)
    }
    const events = { pointerover: show, focusin: show, focusout: hide, pointerdown: hide, keydown: hide, scroll: hide }
    for (const [name, listener] of Object.entries(events)) document.addEventListener(name, listener, true)
    document.documentElement.addEventListener('pointerleave', hide)
    return () => {
      clearTimeout(timer)
      for (const [name, listener] of Object.entries(events)) document.removeEventListener(name, listener, true)
      document.documentElement.removeEventListener('pointerleave', hide)
    }
  }, [])
  useLayoutEffect(() => {
    const box = ref.current
    if (!box || !tip) return
    const { offsetWidth: width, offsetHeight: height } = box
    const { left, right, top, bottom } = tip.at
    // At the left edge there is only room at its side.
    const beside = right < 80
    const x = beside ? right + GAP : (left + right - width) / 2
    // The engine draws its live picture above the page, so a hint in front of it could not be seen.
    const live = document.querySelector('[data-live]')?.getBoundingClientRect()
    const below = bottom + GAP
    const seen = !live || x + width <= live.left || x >= live.right || below + height <= live.top || below >= live.bottom
    const y = beside ? (top + bottom - height) / 2 : below + height <= innerHeight && seen ? below : top - GAP - height
    box.style.left = `${Math.max(GAP, Math.min(x, innerWidth - width - GAP))}px`
    box.style.top = `${y}px`
  }, [tip])
  return tip && <div className="tip" role="tooltip" ref={ref}>{tip.text}</div>
}
