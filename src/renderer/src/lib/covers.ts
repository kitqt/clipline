// The engine draws its live picture above the page, so anything that opens over it would be hidden behind it.
// Whatever floats registers here, and the live picture steps aside while it is covered.
import { useEffect, useSyncExternalStore, type RefObject } from 'react'

const covers = new Set<HTMLElement>()
const listeners = new Set<() => void>()
const changed = (): void => listeners.forEach((listener) => listener())

/** Call in everything that floats over the page. */
export function useCover(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = ref.current
    if (!element) return
    covers.add(element)
    changed()
    const observer = new ResizeObserver(changed)
    observer.observe(element)
    return () => {
      observer.disconnect()
      covers.delete(element)
      changed()
    }
  }, [ref])
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Is anything floating over this element right now? */
export function useCovered(ref: RefObject<HTMLElement | null>): boolean {
  return useSyncExternalStore(subscribe, () => {
    const own = ref.current?.getBoundingClientRect()
    if (!own) return false
    return [...covers].some((element) => {
      const { left, right, top, bottom } = element.getBoundingClientRect()
      return left < own.right && right > own.left && top < own.bottom && bottom > own.top
    })
  })
}
