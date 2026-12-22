// Shows the engine's live picture inside the app's window. Windows draws it in a child window made by the engine.
// macOS needs Streamlabs' node-window-rendering, which copies the engine's shared surface into a view of our own.
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Rect } from '@shared/types'
import { AppError } from '@shared/errors'
import type { PreviewRequest } from './session'

const NAME = 'preview'

interface WindowRendering {
  createWindow(name: string, parent: Buffer): void
  destroyWindow(name: string): void
  connectIOSurface(name: string, surface: number): void
  destroyIOSurface(name: string): void
  moveWindow(name: string, x: number, y: number): void
}

/** What Preview needs from an Electron window */
export interface PreviewWindow {
  getNativeWindowHandle(): Buffer
  getContentSize(): number[]
  webContents: { getZoomFactor(): number }
}

/**
 * From CSS pixels, measured from the top left, to what each system places windows with:
 * real pixels from the top left on Windows, points from the bottom left on macOS.
 */
export function placePreview(area: Rect, options: { mac: boolean; zoom: number; displayScale: number; contentHeight: number }): Rect {
  const { mac, zoom, displayScale, contentHeight } = options
  const scale = mac ? zoom : zoom * displayScale
  const [x, y, width, height] = [area.x, area.y, area.width, area.height].map((value) => Math.round(value * scale)) as [number, number, number, number]
  // The macOS module only takes whole numbers from zero up.
  return { x: Math.max(0, x), y: Math.max(0, mac ? contentHeight - y - height : y), width: Math.max(1, width), height: Math.max(1, height) }
}

export class Preview {
  private rendering: WindowRendering | null = null
  private hasView = false

  constructor(
    private readonly options: {
      mac: boolean
      /** The unpacked node-window-rendering folder */
      module: string
      displayScale: (window: PreviewWindow) => number
      /** Asks the engine to draw; answers with a new surface when macOS needs one */
      draw: (request: PreviewRequest) => Promise<number | null>
    },
  ) {}

  async show(window: PreviewWindow, area: Rect): Promise<void> {
    const { mac, displayScale, draw } = this.options
    const rendering = mac ? this.load() : null
    const place = placePreview(area, {
      mac,
      zoom: window.webContents.getZoomFactor(),
      displayScale: displayScale(window),
      contentHeight: window.getContentSize()[1]!,
    })
    const handle = window.getNativeWindowHandle()
    const surface = await draw({ window: handle, area: place })
    if (!rendering) return
    if (surface !== null) {
      // A surface has a fixed size, so another size needs a new view as well.
      this.hide()
      rendering.createWindow(NAME, handle)
      rendering.connectIOSurface(NAME, surface)
      this.hasView = true
    }
    if (this.hasView) rendering.moveWindow(NAME, place.x, place.y)
  }

  /** Removes our own view. The engine stops drawing separately. */
  hide(): void {
    if (!this.hasView) return
    this.hasView = false
    this.rendering!.destroyWindow(NAME)
    this.rendering!.destroyIOSurface(NAME)
  }

  private load(): WindowRendering {
    if (this.rendering) return this.rendering
    const { module } = this.options
    const unavailable = 'The live preview is not available on this Mac. Clips and recordings still work.'
    if (!existsSync(module)) throw new AppError('preview_unavailable', unavailable)
    try {
      return (this.rendering = createRequire(import.meta.url)(module) as WindowRendering)
    } catch {
      throw new AppError('preview_unavailable', unavailable)
    }
  }
}
