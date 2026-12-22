import type { Unsubscribe } from './contracts'

/** A tiny typed event: one per kind of news a module publishes. */
export class Emitter<Args extends unknown[]> {
  private readonly listeners = new Set<(...args: Args) => void>()

  readonly on = (listener: (...args: Args) => void): Unsubscribe => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  emit(...args: Args): void {
    for (const listener of [...this.listeners]) listener(...args)
  }
}
