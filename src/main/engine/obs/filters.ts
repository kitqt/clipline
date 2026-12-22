// A fixed row of filters on one source.
import type { Osn, OsnFilter, OsnInput } from './osn'

/** Remembers what was set last, so that only changes reach the engine. */
export class Memory {
  private readonly known: Map<string, string>

  /** `initial`: what the engine starts with */
  constructor(initial: Record<string, unknown> = {}) {
    this.known = new Map(Object.entries(initial).map(([name, value]) => [name, JSON.stringify(value)]))
  }

  set<T>(name: string, value: T, apply: (value: T) => void): void {
    const text = JSON.stringify(value)
    if (this.known.get(name) === text) return
    apply(value)
    this.known.set(name, text)
  }
}

/** All filters are always there, switched off when not needed, because their order can then never be wrong. */
export class Filters<Name extends string> {
  private readonly filters: Record<Name, OsnFilter>
  private readonly memory = new Memory()

  constructor(osn: Osn, private readonly input: OsnInput, name: string, types: Record<Name, string>) {
    this.filters = Object.fromEntries(
      Object.entries<string>(types).map(([key, type]) => {
        const filter = osn.FilterFactory.create(type, `${name} ${key}`, {})
        filter.enabled = false
        input.addFilter(filter)
        return [key, filter]
      }),
    ) as Record<Name, OsnFilter>
  }

  /** Null switches the filter off. */
  set(name: Name, settings: object | null): void {
    const filter = this.filters[name]
    if (settings) this.memory.set(`${name} settings`, settings, (value) => filter.update(value))
    this.memory.set(`${name} on`, settings !== null, (on) => (filter.enabled = on))
  }

  release(): void {
    for (const filter of Object.values<OsnFilter>(this.filters)) {
      this.input.removeFilter(filter)
      filter.release()
    }
  }
}
