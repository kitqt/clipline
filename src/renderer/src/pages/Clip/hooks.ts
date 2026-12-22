import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { Size } from './shape'

/** The room an element has, in CSS pixels. */
export function useSize<T extends HTMLElement>(): [RefObject<T | null>, Size] {
  const ref = useRef<T>(null)
  const [size, setSize] = useState<Size>({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = (): void => setSize({ width: element.clientWidth, height: element.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, size]
}

/** Single keys, by their name in lower case. A key that is not in the list is left alone. */
export type Keys = Record<string, ((event: KeyboardEvent) => void) | false | null | undefined>

/** Keys for the open clip. They keep out of the way of fields, menus, questions and the app's own shortcuts. */
export function useKeys(keys: Keys): void {
  const latest = useRef(keys)
  latest.current = keys
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.altKey || document.querySelector('[aria-modal], .menu, .popover')) return
      const target = event.target as HTMLElement
      const command = event.metaKey || event.ctrlKey
      const typing = target.matches('input:not([type="range"], [type="checkbox"], [type="radio"]), textarea, select')
      if (typing) return
      const name = event.key.length === 1 ? event.key.toLowerCase() : event.key
      // A slider that has the focus uses the arrows itself; Space presses the button that has it.
      if (/^(Arrow|Home|End|Page)/.test(name) && target.matches('input[type="range"], input[type="radio"], [role="slider"]:not([data-player-keys])')) return
      if (name === ' ' && target.matches('button, input')) return
      const run = latest.current[`${command ? 'mod+' : ''}${event.shiftKey && command ? 'shift+' : ''}${name}`]
      if (!run) return
      event.preventDefault()
      run(event)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
}

/** Runs once when the component goes away, with what it knew last. */
export function useLast(run: () => void): void {
  const latest = useRef(run)
  latest.current = run
  useEffect(() => () => latest.current(), [])
}
