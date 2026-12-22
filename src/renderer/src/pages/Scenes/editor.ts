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

const sameScenes = (a: SceneCollection, b: SceneCollection): boolean => JSON.stringify(a.scenes) === JSON.stringify(b.scenes)

export class SceneEditor {
  private state: EditorState
  private steps: Step[] = []
  /** How many steps are applied; the ones after it can be redone */
  private applied = 0
  private listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private unsaved = false
  /** The live scene as far as the main process knows */
  private knownActive: string
  /** Live scenes in calls that have not been answered yet; their echoes are ours */
  private inFlight: string[] = []

  constructor(collection: SceneCollection, private readonly transport: SceneTransport) {
    this.state = { collection, canUndo: false, canRedo: false }
    this.knownActive = collection.activeSceneId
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
    this.knownActive = collection.activeSceneId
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
    this.show(step.before)
    this.scheduleSave()
  }

  redo(): void {
    const step = this.steps[this.applied]
    if (!step) return
    this.applied++
    this.show(step.after)
    this.scheduleSave()
  }

  /** Makes a scene live. Not an edit, so it is not undone. */
  activate(sceneId: string): void {
    const { collection } = this.state
    if (sceneId === collection.activeSceneId || !collection.scenes.some((scene) => scene.id === sceneId)) return
    this.show({ ...collection, activeSceneId: sceneId })
    if (this.unsaved) this.flush()
    else void this.send(sceneId, () => this.transport.activate(sceneId))
  }

  /** Handles scenes:changed. Edits are only made here, so the one thing to accept is a scene switched by its shortcut. */
  receive({ activeSceneId }: SceneCollection): void {
    if (activeSceneId === this.knownActive || this.inFlight.includes(activeSceneId)) return
    const { collection } = this.state
    if (!collection.scenes.some((scene) => scene.id === activeSceneId)) return
    this.knownActive = activeSceneId
    this.show({ ...collection, activeSceneId })
  }

  /** Saves right now if anything is waiting. Call when leaving the page. */
  flush(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.unsaved) return
    this.unsaved = false
    const { collection } = this.state
    void this.send(collection.activeSceneId, async () => {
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

  private async send(activeSceneId: string, call: () => Promise<unknown>): Promise<void> {
    this.knownActive = activeSceneId
    this.inFlight.push(activeSceneId)
    await call()
    this.inFlight.splice(this.inFlight.indexOf(activeSceneId), 1)
  }

  private show(collection: SceneCollection): void {
    this.state = { collection, canUndo: this.applied > 0, canRedo: this.applied < this.steps.length }
    this.listeners.forEach((listener) => listener())
  }
}
