import { useEffect, useState, useSyncExternalStore } from 'react'
import { call, on } from '@/lib/api'
import { useApp } from '@/lib/store'
import { SceneEditor, type EditorState } from './editor'
import type { MeasureText } from './model'

/** Kept while the app is open, so undo still works after visiting another page. */
let shared: SceneEditor | null = null
const nothing = { subscribe: () => () => undefined, getState: () => null }

export function useSceneEditor(): { editor: SceneEditor; state: EditorState } | null {
  const { attempt } = useApp()
  const [editor, setEditor] = useState(shared)
  useEffect(() => {
    let left = false
    const stop = on('scenes:changed', (collection) => shared?.receive(collection))
    const flush = (): void => shared?.flush()
    window.addEventListener('pagehide', flush)
    void attempt(() => call('scenes:get')).then((collection) => {
      if (!collection || left) return
      if (shared) shared.load(collection)
      else {
        shared = new SceneEditor(collection, {
          save: (next) => attempt(() => call('scenes:save', next)),
          activate: (id) => attempt(() => call('scenes:activate', id)),
        })
      }
      setEditor(shared)
    })
    return () => {
      left = true
      stop()
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [attempt])
  const state = useSyncExternalStore<EditorState | null>((editor ?? nothing).subscribe, (editor ?? nothing).getState)
  return editor && state ? { editor, state } : null
}

const pen = document.createElement('canvas').getContext('2d')!
export const LINE_HEIGHT = 1.2

export const measureText: MeasureText = (text, fontSize) => {
  pen.font = `${fontSize}px sans-serif`
  const lines = text.split('\n')
  const widest = Math.max(...lines.map((line) => pen.measureText(line).width))
  // A cleared box still needs a size, so that it can be found and typed into again.
  return { width: Math.ceil(Math.max(widest, fontSize)), height: Math.ceil(lines.length * fontSize * LINE_HEIGHT) }
}
