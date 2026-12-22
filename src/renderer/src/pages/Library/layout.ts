// Where every tile is, worked out without the browser, so that a library of thousands only draws what is near the screen.
import type { Day } from './view'

export interface Row {
  top: number
  /** Which clips are in it: from `start` up to, but not including, `end` */
  start: number
  end: number
}
/** A day with its heading, or everything at once when there are no days */
export interface Block {
  key: string
  label: string | null
  top: number
  height: number
  start: number
  end: number
  rows: Row[]
}
export interface Layout {
  blocks: Block[]
  rows: Row[]
  rowHeight: number
  height: number
}
export interface Measures {
  columns: number
  rowHeight: number
  rowGap: number
  /** The heading of a day; 0 = no headings */
  headHeight: number
  blockGap: number
}

export const columnsFor = (width: number, smallest: number, gap: number): number => Math.max(1, Math.floor((width + gap) / (smallest + gap)))

export function layOut(days: Pick<Day, 'key' | 'label' | 'count'>[], measures: Measures): Layout {
  const { columns, rowHeight, rowGap, headHeight, blockGap } = measures
  const rows: Row[] = []
  const blocks: Block[] = []
  let top = 0
  let start = 0
  for (const { key, label, count } of days) {
    if (blocks.length) top += blockGap
    const block: Block = { key, label: headHeight ? label : null, top, height: 0, start, end: start + count, rows: [] }
    let at = top + headHeight
    for (let first = start; first < block.end; first += columns) {
      block.rows.push({ top: at, start: first, end: Math.min(first + columns, block.end) })
      at += rowHeight + rowGap
    }
    rows.push(...block.rows)
    block.height = at - rowGap - top
    blocks.push(block)
    top += block.height
    start = block.end
  }
  return { blocks, rows, rowHeight, height: top }
}

/** The first row that ends below this line */
export function rowBelow({ rows, rowHeight }: Layout, line: number): number {
  return search(rows, (row) => row.top + rowHeight > line)
}
export const rowOf = (rows: Row[], index: number): number => search(rows, (row) => row.end > index)

/** Index of the first row that passes; all rows after it do too. The last row when none does */
function search(rows: Row[], passes: (row: Row) => boolean): number {
  let low = 0
  let high = rows.length - 1
  while (low < high) {
    const middle = (low + high) >> 1
    if (passes(rows[middle]!)) high = middle
    else low = middle + 1
  }
  return low
}

export interface Spot {
  index: number
  /** Kept while moving up and down through rows that are shorter */
  column: number
}

/** Where an arrow key leads. Null when the key does not move anything */
export function step({ rows }: Layout, { index, column }: Spot, key: string, page: number): Spot | null {
  const last = rows.at(-1)!.end - 1
  const at = rowOf(rows, index)
  const across = (next: number): Spot => {
    const clamped = Math.max(0, Math.min(next, last))
    return { index: clamped, column: clamped - rows[rowOf(rows, clamped)]!.start }
  }
  const down = (count: number): Spot => {
    const row = rows[Math.max(0, Math.min(at + count, rows.length - 1))]!
    return { index: Math.min(row.start + column, row.end - 1), column }
  }
  switch (key) {
    case 'ArrowLeft': return across(index - 1)
    case 'ArrowRight': return across(index + 1)
    case 'ArrowUp': return down(-1)
    case 'ArrowDown': return down(1)
    case 'PageUp': return down(-page)
    case 'PageDown': return down(page)
    case 'Home': return across(0)
    case 'End': return across(last)
    default: return null
  }
}
