// Menus and other small panels that hang from a button or from the pointer.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Check } from '@phosphor-icons/react'
import { useCover } from '@/lib/covers'
import './Menu.css'

/** Where it hangs from: a button's edges, or the pointer for a right-click. */
export interface Anchor {
  left: number
  right: number
  top: number
  bottom: number
}
export const anchorOf = (element: Element): Anchor => element.getBoundingClientRect()
export const anchorAt = ({ clientX, clientY }: Pick<MouseEvent, 'clientX' | 'clientY'>): Anchor => ({ left: clientX, right: clientX, top: clientY, bottom: clientY })

export interface MenuItem {
  label: string
  icon?: ReactNode
  /** Small and quiet at the right end: a shortcut, a size, ... */
  hint?: ReactNode
  /** Draws a tick for the chosen one of several, or for something that is on */
  checked?: boolean
  danger?: boolean
  disabled?: boolean
  onSelect: () => void
}
export type MenuEntry = MenuItem | 'line' | { heading: string } | null | false

const GAP = 6

/** Keeps a floating panel next to its anchor and inside the window, and closes it when attention moves elsewhere. */
function useFloating(ref: RefObject<HTMLElement | null>, anchor: Anchor, align: 'start' | 'end', onClose: () => void): void {
  const close = useRef(onClose)
  close.current = onClose
  useCover(ref)
  useLayoutEffect(() => {
    const panel = ref.current!
    const place = (): void => {
      const { offsetWidth: width, offsetHeight: height } = panel
      const below = anchor.bottom + GAP
      const left = align === 'start' ? anchor.left : anchor.right - width
      panel.style.left = `${Math.max(GAP, Math.min(left, innerWidth - width - GAP))}px`
      panel.style.top = `${below + height + GAP <= innerHeight ? below : Math.max(GAP, anchor.top - height - GAP)}px`
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(panel)
    return () => observer.disconnect()
  }, [ref, anchor, align])
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const panel = ref.current!
    const away = (event: Event): void => {
      if (!panel.contains(event.target as Node)) close.current()
    }
    const leave = (event: Event): void => {
      if (event.type !== 'scroll' || !panel.contains(event.target as Node)) close.current()
    }
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('scroll', leave, true)
    window.addEventListener('blur', leave)
    window.addEventListener('resize', leave)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      document.removeEventListener('scroll', leave, true)
      window.removeEventListener('blur', leave)
      window.removeEventListener('resize', leave)
      // Leave focus alone if the chosen action already moved it somewhere.
      if (document.activeElement === document.body || panel.contains(document.activeElement)) before?.focus({ preventScroll: true })
    }
  }, [ref])
}

export function Menu({ label, items, anchor, align = 'start', onClose }: {
  label: string
  items: MenuEntry[]
  anchor: Anchor
  align?: 'start' | 'end'
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useFloating(ref, anchor, align, onClose)
  useEffect(() => ref.current!.querySelector<HTMLElement>('[aria-checked="true"], button:not(:disabled)')?.focus({ preventScroll: true }), [])

  const onKeyDown = (event: KeyboardEvent): void => {
    event.stopPropagation()
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault()
      onClose()
      return
    }
    const buttons = [...ref.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key]
    if (next !== undefined) {
      event.preventDefault()
      buttons.at(next % buttons.length)?.focus()
    } else if (event.key.length === 1 && event.key !== ' ') {
      const letter = event.key.toLowerCase()
      ;[...buttons.slice(at + 1), ...buttons.slice(0, at + 1)].find((button) => button.textContent?.toLowerCase().startsWith(letter))?.focus()
    }
  }
  const ticks = items.some((item) => item && item !== 'line' && 'checked' in item && item.checked !== undefined)
  return createPortal(
    <div className="menu" role="menu" aria-label={label} ref={ref} onKeyDown={onKeyDown}>
      {items.map((item, index) => {
        if (!item) return null
        if (item === 'line') return <hr key={index} />
        if ('heading' in item) return <div key={index} className="menu-heading" role="presentation">{item.heading}</div>
        const { icon, checked, hint, danger, disabled, onSelect } = item
        return (
          <button
            key={`${index} ${item.label}`} type="button" tabIndex={-1} disabled={disabled} data-danger={danger || undefined}
            role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={checked}
            onPointerMove={(event) => event.currentTarget !== document.activeElement && event.currentTarget.focus({ preventScroll: true })}
            onClick={() => {
              onClose()
              onSelect()
            }}
          >
            {ticks && <span className="menu-tick">{checked && <Check weight="bold" />}</span>}
            {icon}
            <span className="menu-label">{item.label}</span>
            {hint && <span className="menu-hint">{hint}</span>}
          </button>
        )
      })}
    </div>,
    document.body,
  )
}

/** Opens and closes one menu. `open` takes a button's click or a right-click. */
export function useMenu(label: string, items: () => MenuEntry[], align?: 'start' | 'end') {
  const [anchor, setAnchor] = useState<Anchor | null>(null)
  const closedAt = useRef(0)
  const close = useCallback(() => {
    closedAt.current = performance.now()
    setAnchor(null)
  }, [])
  return {
    isOpen: anchor !== null,
    open: (event: MouseEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      // Pressing the button again closes the menu first; the click that follows must not bring it back.
      if (event.type === 'click' && performance.now() - closedAt.current < 250) return
      setAnchor(event.type === 'contextmenu' ? anchorAt(event) : anchorOf(event.currentTarget))
    },
    menu: anchor && <Menu label={label} items={items()} anchor={anchor} align={align} onClose={close} />,
  }
}

/** A panel with anything in it. Focus moves into it, and Escape closes it. */
export function Popover({ label, anchor, align = 'start', onClose, children, ...rest }: {
  label: string
  anchor: Anchor
  align?: 'start' | 'end'
  onClose: () => void
  children: ReactNode
} & HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null)
  useFloating(ref, anchor, align, onClose)
  useEffect(() => (ref.current!.querySelector<HTMLElement>('[data-autofocus]') ?? ref.current!).focus({ preventScroll: true }), [])
  return createPortal(
    <div
      {...rest} className={`popover ${rest.className ?? ''}`} role="dialog" aria-label={label} tabIndex={-1} ref={ref}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape') onClose()
      }}
    >
      {children}
    </div>,
    document.body,
  )
}

/** Like useMenu, for a Popover. `content` receives a function that closes it. With `within`, it is as wide as that element around the button. */
export function usePopover(label: string, content: (close: () => void) => ReactNode, align?: 'start' | 'end', within?: string) {
  const [anchor, setAnchor] = useState<Anchor | null>(null)
  const closedAt = useRef(0)
  const close = useCallback(() => {
    closedAt.current = performance.now()
    setAnchor(null)
  }, [])
  return {
    isOpen: anchor !== null,
    open: (event: MouseEvent): void => {
      if (performance.now() - closedAt.current < 250) return
      const button = anchorOf(event.currentTarget)
      const around = within && event.currentTarget.closest(within)
      setAnchor(around ? { ...button, left: anchorOf(around).left, right: anchorOf(around).right, top: button.top, bottom: button.bottom } : button)
    },
    popover: anchor && <Popover label={label} anchor={anchor} align={align} style={within ? { width: anchor.right - anchor.left } : undefined} onClose={close}>{content(close)}</Popover>,
  }
}
