import type { CSSProperties } from 'react'
import { AppWindow, GameController, Image, Monitor, PaintBucket, TextT, Webcam, type Icon } from '@phosphor-icons/react'
import { CANVAS } from '@shared/constants'
import type { Layer, LayerKind } from '@shared/types'
import './SceneMap.css'

const LAYER_ICONS: Record<LayerKind, Icon> = {
  display: Monitor, window: AppWindow, game: GameController, webcam: Webcam, image: Image, text: TextT, color: PaintBucket,
}

const percent = (value: number, of: number): string => `${(value / of) * 100}%`

/** Where everything in a scene goes, drawn as a plan. The live picture lies on top of it, so it shows while there is none. */
export function SceneMap({ layers }: { layers: Layer[] }) {
  return (
    <div className="home-map" aria-hidden="true">
      {layers.filter((layer) => layer.visible).toReversed().map(({ id, name, source, rect, effects }) => {
        const place: CSSProperties = {
          left: percent(rect.x, CANVAS.width), top: percent(rect.y, CANVAS.height), width: percent(rect.width, CANVAS.width), height: percent(rect.height, CANVAS.height),
        }
        if (source.kind === 'color') return <div key={id} className="home-map-layer" data-kind="color" style={{ ...place, background: source.color }} />
        const Sign = LAYER_ICONS[source.kind]
        return (
          <div key={id} className="home-map-layer" data-kind={source.kind} data-shape={effects?.shape} style={place}>
            <Sign />
            <span>{source.kind === 'text' ? source.text : name}</span>
          </div>
        )
      })}
    </div>
  )
}
