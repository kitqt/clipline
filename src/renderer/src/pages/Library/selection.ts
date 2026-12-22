// Choosing several clips the way files are chosen everywhere: one by one, or everything between two of them.
export interface Selection {
  ids: ReadonlySet<string>
  /** Where a range starts */
  anchor: string | null
  /** What was chosen before the range began, so that a range can grow and shrink without losing it */
  before: ReadonlySet<string>
}

export const NOTHING: Selection = { ids: new Set(), anchor: null, before: new Set() }

export function toggle({ ids }: Selection, id: string): Selection {
  const next = new Set(ids)
  if (!next.delete(id)) next.add(id)
  return { ids: next, anchor: id, before: next }
}

/** Everything from the anchor to this clip, in the order on screen. `from` is the anchor when nothing is chosen yet. */
export function extendTo(selection: Selection, id: string, order: string[], from: string = id): Selection {
  const anchor = selection.ids.size > 0 && selection.anchor !== null && order.includes(selection.anchor) ? selection.anchor : from
  const ends = [order.indexOf(anchor), order.indexOf(id)].sort((a, b) => a - b) as [number, number]
  return { ids: new Set([...selection.before, ...order.slice(ends[0], ends[1] + 1)]), anchor, before: selection.before }
}

/** Adds these, or takes them out when all of them were chosen already. For a whole day. */
export function toggleAll({ ids, anchor }: Selection, some: string[]): Selection {
  const next = new Set(ids)
  const all = some.every((id) => ids.has(id))
  for (const id of some) all ? next.delete(id) : next.add(id)
  return { ids: next, anchor, before: next }
}

export function selectAll(order: string[]): Selection {
  const ids = new Set(order)
  return { ids, anchor: order[0] ?? null, before: ids }
}

/** Forgets clips that are no longer on screen, so that nothing unseen is ever deleted. The same object when nothing changed. */
export function keepOnly(selection: Selection, order: string[]): Selection {
  if (!selection.ids.size) return selection
  const shown = new Set(order)
  const left = [...selection.ids].filter((id) => shown.has(id))
  if (left.length === selection.ids.size) return selection
  return { ids: new Set(left), anchor: selection.anchor, before: new Set([...selection.before].filter((id) => shown.has(id))) }
}
