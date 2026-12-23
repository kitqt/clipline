// Room in the top bar. How much it needs depends on the shortcuts, the uploads and the recording, not only on the window,
// so it is measured. The names of the pages always stay; everything else gives way step by step (see app.css).
import { useLayoutEffect, useRef, type RefObject } from 'react'

const STEPS = 5

/** `space` is the part of the bar that takes up what is left. Once it has no width, the bar is too full. */
export function useFit(space: RefObject<HTMLElement | null>): RefObject<HTMLElement | null> {
  const bar = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const element = bar.current!
    const fit = (): void => {
      for (let step = 0; step <= STEPS; step++) {
        element.dataset['tight'] = String(step)
        if (space.current!.offsetWidth > 0) return
      }
    }
    fit()
    const size = new ResizeObserver(fit)
    size.observe(element)
    const content = new MutationObserver(fit)
    content.observe(element, { childList: true, characterData: true, subtree: true })
    // The words are wider once the app's own font is there.
    void document.fonts.ready.then(fit)
    return () => {
      size.disconnect()
      content.disconnect()
    }
  }, [space])
  return bar
}
