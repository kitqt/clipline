import { AppWindow, GameController, Image, Monitor, PaintBucket, TextT, UserFocus, type Icon } from '@phosphor-icons/react'
import type { LayerKind } from '@shared/types'

export const KIND_ICONS: Record<LayerKind, Icon> = {
  display: Monitor, window: AppWindow, game: GameController, webcam: UserFocus, image: Image, text: TextT, color: PaintBucket,
}
