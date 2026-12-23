import { useEffect, useRef, type RefObject } from 'react'
import type { Rect } from '@shared/types'
import { call } from './api'
import { useCovered } from './covers'

/**
 * Where the engine should draw the live picture, in window coordinates. Null while part of the stage is
 * scrolled away: the picture is drawn above the page and would cover whatever is there instead.
 */
export function previewArea(stage: Rect, view: Rect): Rect | null {
  const inside =
    stage.width >= 1 && stage.height >= 1 &&
    stage.x >= view.x - 1 && stage.y >= view.y - 1 &&
    stage.x + stage.width <= view.x + view.width + 1 && stage.y + stage.height <= view.y + view.height + 1
  return inside ? { x: Math.round(stage.x), y: Math.round(stage.y), width: Math.round(stage.width), height: Math.round(stage.height) } : null
}

const viewOf = (element: HTMLElement): Rect => (element.closest('main') ?? document.documentElement).getBoundingClientRect()

/**
 * Keeps the engine's live picture exactly over an element while `show` is true and nothing floats over it. Drawing it
 * takes from the graphics card what a game could use, so callers also ask useAway.
 * `data-live` marks the element meanwhile, so that hints can stay clear of it.
 */
export function usePreview(target: RefObject<HTMLElement | null>, show: boolean, onFail: () => void): void {
  const covered = useCovered(target)
  const fail = useRef(onFail)
  fail.current = onFail
  useEffect(() => {
    const element = target.current
    if (!show || covered || !element) return
    let last: string | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const update = (): void => {
      timer = undefined
      if (document.visibilityState !== 'visible') return
      const area = previewArea(element.getBoundingClientRect(), viewOf(element))
      // The same place takes other pixels on a display with another scale.
      const wanted = JSON.stringify([area, devicePixelRatio])
      if (wanted === last) return
      last = wanted
      element.toggleAttribute('data-live', area !== null)
      const sent = area ? call('preview:show', area) : call('preview:hide')
      sent.catch(() => fail.current())
    }
    const schedule = (): void => void (timer ??= setTimeout(update, 60))
    const comeBack = (): void => {
      last = undefined
      schedule()
    }
    // Closed, minimised, or completely behind another window
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') return comeBack()
      element.removeAttribute('data-live')
      call('preview:hide').catch(() => undefined)
    }
    // The stage can move without changing size, but not without something around it changing size.
    const observer = new ResizeObserver(schedule)
    for (let node: HTMLElement | null = element; node; node = node.parentElement) observer.observe(node)
    window.addEventListener('resize', schedule)
    document.addEventListener('scroll', schedule, { capture: true, passive: true })
    window.addEventListener('focus', comeBack)
    document.addEventListener('visibilitychange', onVisibility)
    update()
    return () => {
      clearTimeout(timer)
      element.removeAttribute('data-live')
      observer.disconnect()
      window.removeEventListener('resize', schedule)
      document.removeEventListener('scroll', schedule, { capture: true })
      window.removeEventListener('focus', comeBack)
      document.removeEventListener('visibilitychange', onVisibility)
      call('preview:hide').catch(() => undefined)
    }
  }, [target, show, covered])
}
