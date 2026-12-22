import { expect, it } from 'vitest'
import type { Layer, LayerSource, Scene } from '@shared/types'
import { wouldBeBlack } from '@shared/screenAccess'

const layer = (source: LayerSource, visible = true): Layer => ({
  id: 'l', name: 'Layer', source, rect: { x: 0, y: 0, width: 10, height: 10 }, visible, locked: false,
})
const scene = (...layers: Layer[]): Scene => ({ id: 's', name: 'Scene', hotkey: null, layers })
const display = layer({ kind: 'display', displayId: 'primary' })
const camera: LayerSource = { kind: 'webcam', deviceId: 'c' }

it('is black when only the screen is shown and access is missing', () => {
  expect(wouldBeBlack(scene(display), 'denied')).toBe(true)
  expect(wouldBeBlack(scene(display), 'not_asked')).toBe(true)
  expect(wouldBeBlack(scene(display, layer(camera, false)), 'denied')).toBe(true)
})

it('is not black with access, with something else to show, or with a scene left empty on purpose', () => {
  expect(wouldBeBlack(scene(display), 'granted')).toBe(false)
  expect(wouldBeBlack(scene(display), 'not_needed')).toBe(false)
  expect(wouldBeBlack(scene(display, layer(camera)), 'denied')).toBe(false)
  expect(wouldBeBlack(scene(), 'denied')).toBe(false)
  expect(wouldBeBlack(undefined, 'denied')).toBe(false)
})
