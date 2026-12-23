// The scenes being edited: undo history, saving, and staying in step with the main process.
import type { SceneCollection } from '@shared/types'

/** Calls resolve to undefined when they failed (the person has already been told). */
export interface SceneTransport {
  save(collection: SceneCollection): Promise<SceneCollection | undefined>
  activate(sceneId: string): Promise<SceneCollection | undefined>
}

export interface EditorState {
  collection: SceneCollection
  canUndo: boolean
  canRedo: boolean
}

interface Step {
  before: SceneCollection
  after: SceneCollection
  /** Edits with the same tag made in quick succession are undone together, e.g. typing a name */
  tag: string | null
  at: number
}

const SAVE_MS = 150
const SAME_EDIT_MS = 1000
const MAX_STEPS = 200

/** What is in clips: a scene, or something picked on the Capture page */
const liveKey = ({ activeSceneId, quick }: SceneCollection): string => (quick ? JSON.stringify(quick) : activeSceneId)
const sameScenes = (a: SceneCollection, b: SceneCollection): boolean => JSON.stringify(a.scenes) === JSON.stringify(b.scenes)

export class SceneEditor {
  private state: EditorState
  private steps: Step[] = []
  /** How many steps are applied; the ones after it can be redone */
  private applied = 0
  private listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private unsaved = false
  /** What is live as far as the main process knows */
  private knownLive: string
  /** The same for calls that have not been answered yet; their echoes are ours */
  private inFlight: string[] = []

  constructor(collection: SceneCollection, private readonly transport: SceneTransport) {
    this.state = { collection, canUndo: false, canRedo: false }
    this.knownLive = liveKey(collection)
  }

  // Bound, because React calls these without the object.
  readonly getState = (): EditorState => this.state
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** Takes what the main process has when the page opens. History survives unless something else changed the scenes. */
  load(collection: SceneCollection): void {
    if (this.unsaved || this.inFlight.length > 0) return
    if (!sameScenes(collection, this.state.collection)) {
      this.steps = []
      this.applied = 0
    }
    this.knownLive = liveKey(collection)
    this.show(collection)
  }

  change(update: (collection: SceneCollection) => SceneCollection, tag: string | null = null): void {
    const before = this.state.collection
    const after = update(before)
    if (after === before || (after.activeSceneId === before.activeSceneId && sameScenes(after, before))) return
    const now = Date.now()
    const last = this.steps[this.applied - 1]
    const joins = tag !== null && last?.tag === tag && now - last.at < SAME_EDIT_MS && this.applied === this.steps.length
    if (joins) {
      last.after = after
      last.at = now
    } else {
      this.steps = [...this.steps.slice(0, this.applied), { before, after, tag, at: now }].slice(-MAX_STEPS)
      this.applied = this.steps.length
    }
    this.show(after)
    this.scheduleSave()
  }

  /** Undo returns to the scene the change was made in, so the person sees what changed. */
  undo(): void {
    const step = this.steps[this.applied - 1]
    if (!step) return
    this.applied--
    this.show({ ...step.before, quick: this.state.collection.quick })
    this.scheduleSave()
  }

  redo(): void {
    const step = this.steps[this.applied]
    if (!step) return
    this.applied++
    this.show({ ...step.after, quick: this.state.collection.quick })
    this.scheduleSave()
  }

  /** Makes a scene live. Not an edit, so it is not undone. */
  activate(sceneId: string): void {
    const { collection } = this.state
    if ((sceneId === collection.activeSceneId && !collection.quick) || !collection.scenes.some((scene) => scene.id === sceneId)) return
    this.show({ ...collection, activeSceneId: sceneId, quick: null })
    if (this.unsaved) this.flush()
    else void this.send(() => this.transport.activate(sceneId))
  }

  /** Handles scenes:changed. Edits are only made here, so the one thing to accept is what is live, such as a scene switched by its shortcut. */
  receive(news: SceneCollection): void {
    const live = liveKey(news)
    if (live === this.knownLive || this.inFlight.includes(live)) return
    const { activeSceneId, quick } = news
    const { collection } = this.state
    if (!collection.scenes.some((scene) => scene.id === activeSceneId)) return
    this.knownLive = live
    this.show({ ...collection, activeSceneId, quick })
  }

  /** Saves right now if anything is waiting. Call when leaving the page. */
  flush(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.unsaved) return
    this.unsaved = false
    const { collection } = this.state
    void this.send(async () => {
      const saved = await this.transport.save(collection)
      // Keep it for the next change or when leaving, whichever comes first.
      if (!saved) this.unsaved = true
      return saved
    })
  }

  private scheduleSave(): void {
    this.unsaved = true
    // Not restarted by later changes, so the live picture keeps following a slider that is still moving.
    this.timer ??= setTimeout(() => this.flush(), SAVE_MS)
  }

  private async send(call: () => Promise<unknown>): Promise<void> {
    const live = liveKey(this.state.collection)
    this.knownLive = live
    this.inFlight.push(live)
    await call()
    this.inFlight.splice(this.inFlight.indexOf(live), 1)
  }

  private show(collection: SceneCollection): void {
    this.state = { collection, canUndo: this.applied > 0, canRedo: this.applied < this.steps.length }
    this.listeners.forEach((listener) => listener())
  }
}
