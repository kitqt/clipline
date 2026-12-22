/** Two marks closer than this are the same moment. */
const SAME_MS = 250

export function addMoment(markers: number[], ms: number): number[] {
  const at = Math.round(ms)
  return markers.some((marker) => Math.abs(marker - at) < SAME_MS) ? markers : [...markers, at].sort((a, b) => a - b)
}
