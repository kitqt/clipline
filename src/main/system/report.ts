// One text that helps to find a problem, without anything that says who somebody is.
import { readFileSync } from 'node:fs'
import { homedir, hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import { APP_NAME } from '@shared/constants'
import { redact } from './log'

const LOG_LINES = 400
/** Left out whatever they hold: names of people, servers and channels, and words people typed themselves */
const PRIVATE = /^(label|name|title|text|email|user(name)?|(channel|guild|servers?|webhook|message)(id|url|name)?|mainId|uploadMessage)$|token|secret|password/i

export function createReport(options: {
  logDir: string
  /** One part per key: app, system, settings, engine, ... */
  collect: () => Record<string, unknown>
}): () => string {
  const { logDir, collect } = options

  const parts = (): [string, string[]][] => {
    try {
      return Object.entries(collect()).map(([name, value]) => [name, lines(value)])
    } catch (error) {
      return [['problem', [`could not collect everything: ${String(error)}`]]]
    }
  }
  const logLines = (): string[] => {
    const read = (name: string): string[] => {
      try {
        return readFileSync(join(logDir, name), 'utf8').split('\n').filter(Boolean)
      } catch {
        return []
      }
    }
    const newest = read('app.log')
    const older = newest.length < LOG_LINES ? read('app.old.log') : []
    return [...older, ...newest].slice(-LOG_LINES)
  }

  return () => {
    const all: [string, string[]][] = [...parts(), ['log', logLines()]]
    const text = all.map(([name, content]) => `== ${name} ==\n${content.join('\n') || '(nothing)'}\n`).join('\n')
    return `${APP_NAME} report, ${new Date().toISOString()}\n\n${anonymous(text)}`
  }
}

/** "video.height: 1080", one line per value */
function lines(value: unknown, path = '', depth = 0): string[] {
  const key = path.split('.').at(-1)!
  if (key && PRIVATE.test(key)) return [`${path}: ${value === null || value === '' ? '(nothing)' : '(left out)'}`]
  if (typeof value === 'object' && value !== null && depth < 6) {
    const entries = Object.entries(value)
    if (!entries.length) return path ? [`${path}: (nothing)`] : []
    return entries.flatMap(([name, item]) => lines(item, path ? `${path}.${name}` : name, depth + 1))
  }
  return [path ? `${path}: ${String(value)}` : String(value)]
}

const literally = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function anonymous(text: string): string {
  // Paths also appear with doubled backslashes, the way errors print them.
  const home = homedir().split(/[\\/]+/).map(literally).join('[\\\\/]+')
  let result = redact(text)
    .replace(new RegExp(`${home}(?![\\w-])`, 'gi'), '~')
    // Homes of other people on this computer, and Windows' short names such as JOSEDA~1
    .replace(/(?:[a-z]:)?[\\/]+(?:Users|home)[\\/]+(?!Shared\b|Public\b)([^\\/"'\n:]+(?=[\\/])|[^\\/\s"':,;)\]]+)/gi, '~')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/(discord(?:app)?\.com\/(?:channels|users|invite)\/)[^\s"')\]]+/gi, '$1[hidden]')
    .replace(/(discord\.gg\/)[^\s"')\]]+/gi, '$1[hidden]')
    // Discord numbers its servers, channels and people like this.
    .replace(/\b\d{17,20}\b/g, '[id]')
  for (const [name, stand] of [[hostname(), '[computer]'], [hostname().split('.')[0]!, '[computer]'], [userInfo().username, '[user]']] as const) {
    // A very short name would take half of all words with it.
    if (name.length > 2) result = result.replace(new RegExp(`(?<![\\w])${literally(name)}(?![\\w])`, 'gi'), stand)
  }
  return result
}
