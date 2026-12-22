// Finds out which program is in front, so clips can be named and sorted by game.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Platform } from '@shared/types'
import type { FrontApp, Log } from '../contracts'

/** A clip never waits longer than this for a name. */
const LIMIT_MS = 700
const MAX_LENGTH = 60

type Run = (file: string, args: string[]) => Promise<string>
const start: Run = async (file, args) => (await promisify(execFile)(file, args, { timeout: LIMIT_MS })).stdout

export function createFrontApp(options: {
  platform: Platform
  /** Electron's list of windows, front-most first. Only used on Windows */
  windows: () => Promise<{ id: string; name: string }[]>
  ownName: string
  run?: Run
  log: Log
}): FrontApp {
  const { platform, windows, ownName, run = start, log } = options

  const onMac = async (): Promise<string | null> => {
    const front = (await run('/usr/bin/lsappinfo', ['front'])).trim()
    if (!front.startsWith('ASN:')) return null
    const info = await run('/usr/bin/lsappinfo', ['info', '-only', 'name,bundleid', front])
    const read = (key: string): string => new RegExp(`"${key}"="(.*)"`).exec(info)?.[1] ?? ''
    return MAC_SYSTEM.test(read('CFBundleIdentifier')) ? null : cleanName(read('LSDisplayName'))
  }
  const onWindows = async (): Promise<string | null> => {
    // The message over the game has no title, and lies in front of everything.
    const front = (await windows()).find(({ name }) => name.trim())
    return front ? programOf(front.name) : null
  }

  return async () => {
    let timer: NodeJS.Timeout | undefined
    try {
      const late = new Promise<null>((resolve) => void (timer = setTimeout(resolve, LIMIT_MS, null)))
      const name = await Promise.race([platform === 'darwin' ? onMac() : onWindows(), late])
      return name === ownName ? null : name
    } catch (error) {
      log('front-app', 'could not tell which program is in front', error)
      return null
    } finally {
      clearTimeout(timer)
    }
  }
}

/** Finder with its desktop, and the parts of macOS that can be in front for a moment */
const MAC_SYSTEM = /^com\.apple\.(finder|dock|loginwindow|spotlight|systemuiserver|controlcenter|notificationcenterui|screensaver\.engine)$/i

/* ---------- From a window title to a program ---------- */

/** Explorer in the languages it is seen in most, and the parts of Windows that can be in front for a moment */
const WINDOWS_SYSTEM = new RegExp(`^(${[
  'program manager', '(file|windows) explorer', 'explorer', 'datei-explorer', 'explorador de (archivos|ficheiros|arquivos)',
  'explorateur de fichiers', 'esplora file', 'verkenner', 'eksplorator plików', 'проводник', 'エクスプローラー', '文件资源管理器', '파일 탐색기',
  'start', 'search', 'task (switching|view)', 'windows (input experience|shell experience host|default lock screen)', 'snipping tool',
].join('|')})$`, 'i')
/** Private windows and test versions add words, in every language */
const BROWSER = /^(google chrome|mozilla firefox|microsoft edge)\b/i
/** Most programs end their title with their name. These begin with it, and what follows changes all the time. */
const NAME_FIRST =
  /^(minecraft\*?( [\d.]+)?|terraria|osu!|runelite|roblox|factorio|obs|dolphin|retroarch|ryujinx|yuzu|cemu|pcsx2|rpcs3)(?=$|\s*[:*]|\s+\d)/i
/** Not a name but a technical remark, as in "(Vulkan)" or "(3440x1440)" */
const REMARK = /\b(fps|dx ?1?\d|d3d\w*|direct3d ?\d*|vulkan|opengl|x64|x86|(64|32)[- ]?bit|not responding|\d{3,4} ?x ?\d{3,4})\b/i
const COUNTER = /\s*\b(fps\W*\d[\d.,]*|\d[\d.,]* ?fps)$/i
const ONLY_NUMBERS = /^\W*(v(ersion)? ?)?\d[\d.,]*\W*(ms|%)?\W*$/i
/** "v1.38290", "1.1.100", "build 4021". Not "Portal 2" or "Minecraft 1.21": there the number may well belong to the name. */
const VERSION = /\s+[([]?((v|ver|version|build|rev) ?\.?\d[\w.-]*|\d+(\.\d+){2,}[\w.-]*)[)\]]?$/i

function programOf(title: string): string | null {
  const text = tidy(title).replace(/^\(\d+\+?\) */, '').replace(/^administrator: /i, '').replace(/ *(\(c\)|©) ?\d{4}.*$/i, '')
  const parts = text.split(/ [-–—|] /).map(withoutRemarks).filter(Boolean)
  const names = parts.length > 1 ? parts.filter((part) => !ONLY_NUMBERS.test(part)) : parts
  const last = names.at(-1) ?? ''
  const name = NAME_FIRST.exec(names[0] ?? '')?.[0] ?? BROWSER.exec(last)?.[0] ?? last
  return WINDOWS_SYSTEM.test(name) ? null : cleanName(name)
}

function withoutRemarks(part: string): string {
  let text = part.trim()
  // Several can follow each other: "Game v1.2.3 (64-bit, DX12) [60 FPS]"
  for (let before = ''; before !== text; ) {
    before = text
    text = text
      .replace(/\s*[([]([^()[\]]*)[)\]]$/, (all, inside: string) => (REMARK.test(inside) || /^[\d\W]+(wt)?$/i.test(inside) ? '' : all))
      .replace(COUNTER, '')
      .replace(VERSION, '')
      .trim()
  }
  return REMARK.exec(text)?.[0] === text ? '' : text
}

/** Without invisible characters, which Edge for one has in its name */
const tidy = (text: string): string => text.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim()

/** Safe as the name of a folder on both systems */
function cleanName(name: string): string | null {
  const text = tidy(name.replace(/[™®©]/g, '').replace(/[\\/|]/g, ' ').replace(/[:*?"<>]/g, ''))
  const short = [...text].slice(0, MAX_LENGTH).join('').replace(/^[. ]+|[. ]+$/g, '')
  return !short || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(short) ? null : short
}
