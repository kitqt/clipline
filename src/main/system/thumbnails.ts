// Small pictures of screens and windows, to choose one by its looks instead of its name.
import type { CaptureOptions, DisplayOption, Platform } from '@shared/types'

type Capturer = Pick<Electron.DesktopCapturer, 'getSources'>
type Screens = Pick<Electron.Screen, 'getAllDisplays' | 'getPrimaryDisplay'>

const SIZE = { width: 320, height: 180 }
const JPEG_QUALITY = 72

/** By the ids of the options. Whatever has no picture, such as a minimised window, is left out. */
export async function takeThumbnails(
  { displays, windows }: Pick<CaptureOptions, 'displays' | 'windows'>, { desktopCapturer, screen, platform }: { desktopCapturer: Capturer; screen: Screens; platform: Platform },
): Promise<Record<string, string>> {
  const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: SIZE })
  const pictures: Record<string, string> = {}
  const keep = (id: string, source: Electron.DesktopCapturerSource | undefined): void => {
    if (source && !source.thumbnail.isEmpty()) pictures[id] = `data:image/jpeg;base64,${source.thumbnail.toJPEG(JPEG_QUALITY).toString('base64')}`
  }
  for (const [id, number] of matchDisplays(displays, screen)) keep(id, sources.find((source) => source.id.startsWith('screen:') && source.display_id === number))
  const shown = sources.filter(({ id }) => id.startsWith('window:'))
  // macOS numbers its windows, and both lists use that number. Windows' list has only the title in common.
  for (const { id, title } of windows) keep(id, shown.find((source) => (platform === 'darwin' ? source.id.split(':')[1] === id : source.name === title)))
  return pictures
}

/** The recorder and Electron each have their own ids for displays. What they share is which one is the main one, the name and the size. */
function matchDisplays(displays: DisplayOption[], screen: Screens): [id: string, electronId: string][] {
  const main = screen.getPrimaryDisplay().id
  const left = screen.getAllDisplays().filter(({ id }) => id !== main)
  return displays.flatMap((display): [string, string][] => {
    if (display.primary) return [[display.id, String(main)]]
    const sameSize = ({ size, scaleFactor }: Electron.Display): boolean =>
      [1, scaleFactor].some((scale) => Math.abs(size.width * scale - display.width) < 2 && Math.abs(size.height * scale - display.height) < 2)
    const named = left.filter(({ label }) => label === display.name)
    const found = [named, left.filter(sameSize), left].find((candidates) => candidates.length === 1)?.[0]
    return found ? [[display.id, String(found.id)]] : []
  })
}
