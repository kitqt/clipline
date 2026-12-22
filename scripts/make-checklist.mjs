// Turns docs/windows-checklist.md into one page with boxes to tick, to hand over together with the installer.
//   node scripts/make-checklist.mjs            writes dist/windows-checklist.html
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const escape = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const words = (text) =>
  escape(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\[([^\]]+)\]\((#[^)]+|https:[^)]+)\)/g, '<a href="$2">$1</a>')
const idOf = (heading) => heading.toLowerCase().replace(/[^a-z0-9 -]/g, '').replaceAll(' ', '-')

const STYLE = `body{margin:0;background:#1a1a1c;color:#ececf0;font:15px/1.55 "Segoe UI",system-ui,sans-serif}main{max-width:760px;margin:0 auto;padding:40px 24px 80px}h1{font-size:26px;margin:0 0 12px}h2{font-size:18px;margin:40px 0 8px}p,li{color:#c9c9d0}b{color:#ececf0;font-weight:600}a{color:#7aa7ff}code{font:13px Consolas,monospace;background:#2a2a2e;padding:1px 5px;border-radius:4px}
.steps{list-style:none;margin:12px 0;padding:0;border:1px solid #333338;border-radius:8px}.steps li+li{border-top:1px solid #333338}.steps label{display:grid;grid-template-columns:20px 22px 1fr;gap:10px;padding:12px 14px;cursor:pointer}.steps label:hover{background:#212124}input{width:18px;height:18px;margin:3px 0 0;accent-color:#2f6fe4}.n{color:#8d8d96}.want{display:block;margin-top:4px;color:#9a9aa4}li:has(:checked) label{opacity:.55}@media print{body{background:#fff;color:#000}p,li,b,.want,.n{color:#000}}`
const SCRIPT = `document.querySelectorAll('input').forEach((b)=>{const k='clipline-${version}-'+b.name;try{b.checked=localStorage[k]==='1';b.onchange=()=>localStorage[k]=b.checked?'1':'0'}catch{}})`

const html = []
let list = null
const open = (kind, tag) => {
  if (list?.kind === kind) return
  if (list) html.push(`</${list.end}>`)
  list = kind && { kind, end: tag.split(' ')[0] }
  if (kind) html.push(`<${tag}>`)
}
for (const line of readFileSync('docs/windows-checklist.md', 'utf8').split('\n')) {
  const step = /^\| (\d+) \| (.+) \| (.+) \| *\|$/.exec(line)
  const heading = /^(#{1,3}) (.+)$/.exec(line)
  const item = /^(-|\d+\.) (.+)$/.exec(line)
  if (step) {
    open('steps', 'ul class="steps"')
    const [, number, todo, want] = step
    html.push(`<li><label><input type="checkbox" name="${number}"><span class="n">${number}</span><span><span>${words(todo)}</span><span class="want">${words(want)}</span></span></label></li>`)
  } else if (item) {
    open(item[1] === '-' ? 'points' : 'numbers', item[1] === '-' ? 'ul' : 'ol')
    html.push(`<li>${words(item[2])}</li>`)
  } else if (heading) {
    open(null)
    html.push(`<h${heading[1].length} id="${idOf(heading[2])}">${words(heading[2])}</h${heading[1].length}>`)
  } else if (/^\|/.test(line) || /^Date: _/.test(line)) continue // the heads of the tables, and the lines to fill in on paper
  else if (line.trim()) {
    open(null)
    html.push(`<p>${words(line.replace('Put an `x` in the last column if it works.', 'Tick the box if it works.'))}</p>`)
  }
}
open(null)
mkdirSync('dist', { recursive: true })
writeFileSync('dist/windows-checklist.html', `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Clipline ${version}: Windows checklist</title>\n<style>${STYLE}</style>\n<main>${html.join('\n')}</main><script>${SCRIPT}</script></html>\n`)
console.log(`dist/windows-checklist.html, ${html.filter((part) => part.includes('checkbox')).length} steps`)
