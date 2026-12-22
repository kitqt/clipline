const MIB = 1024 * 1024

/** "27 MB". Uses the same 1024-based megabytes as Discord's limit so the two compare directly. */
export function formatSize(bytes: number): string {
  if (bytes < MIB) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  const mb = bytes / MIB
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`
  const gb = mb / 1024
  return gb < 1024 ? `${gb < 100 ? gb.toFixed(1) : Math.round(gb)} GB` : `${(gb / 1024).toFixed(1)} TB`
}

/** "0:32", "1:04:09" */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

/** "Just now", "12 min ago", "Today at 14:05", "Yesterday at 09:10", "3 Dec at 18:22" */
export function formatWhen(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes} min ago`
  const date = new Date(at)
  const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const today = new Date(now)
  const yesterday = new Date(now)
  yesterday.setDate(today.getDate() - 1)
  if (date.toDateString() === today.toDateString()) return `Today at ${time}`
  if (date.toDateString() === yesterday.toDateString()) return `Yesterday at ${time}`
  const sameYear = date.getFullYear() === today.getFullYear()
  const day = date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })
  return `${day} at ${time}`
}

/** "30 seconds", "12.4 seconds", "1 minute", "21 min 24 s", "1 h 4 min" */
export function lengthInWords(ms: number, tenths = false): string {
  if (ms < 60_000) {
    const seconds = tenths ? (ms / 1000).toFixed(1) : String(Math.max(1, Math.round(ms / 1000)))
    if (seconds !== '60' && seconds !== '60.0') return `${seconds} ${seconds === '1' || seconds === '1.0' ? 'second' : 'seconds'}`
  }
  const total = Math.round(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h) return m ? `${h} h ${m} min` : h === 1 ? '1 hour' : `${h} hours`
  return s ? `${m} min ${s} s` : m === 1 ? '1 minute' : `${m} minutes`
}

/** What each system calls these places. */
export const placeNames = (platform: string) =>
  platform === 'win32'
    ? { trash: 'Recycle Bin', show: 'Show in Explorer' }
    : { trash: 'Trash', show: platform === 'darwin' ? 'Show in Finder' : 'Show in folder' }

const MAC: Record<string, string> = {
  CommandOrControl: '⌘', CmdOrCtrl: '⌘', Command: '⌘', Cmd: '⌘', Control: '⌃', Ctrl: '⌃', Alt: '⌥', Option: '⌥', Shift: '⇧',
}
/** As printed on the keys */
const WIN: Record<string, string> = {
  CommandOrControl: 'Ctrl', CmdOrCtrl: 'Ctrl', Control: 'Ctrl', Super: 'Win', Option: 'Alt', Return: 'Enter', PageUp: 'Page Up', PageDown: 'Page Down',
  numadd: 'Num +', numsub: 'Num -', nummult: 'Num *', numdiv: 'Num /',
}

/** Splits "Alt+F10" into the key caps to draw. */
export function keyCaps(accelerator: string, platform: string): string[] {
  const names = platform === 'darwin' ? MAC : WIN
  return accelerator.split('+').map((key) => names[key] ?? key.replace(/^num(\d)$/, 'Num $1'))
}
