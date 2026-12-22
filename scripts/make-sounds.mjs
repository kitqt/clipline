// Makes the short sounds in resources/sounds. Run again after changing anything here:
//   node scripts/make-sounds.mjs
//
// All are soft, wooden-sounding notes. "saved" steps up, high; "problem" steps down, low. Recording starts and stops
// with the same two notes in between, up and then back down.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const RATE = 44100
const PEAK = 0.35 // about -9 dB: audible over a game without being startling

const SOUNDS = {
  saved: { seconds: 0.36, notes: [{ at: 0, hz: 659.26 }, { at: 0.085, hz: 987.77 }] }, // E5, B5
  problem: { seconds: 0.46, notes: [{ at: 0, hz: 392 }, { at: 0.13, hz: 311.13 }] }, // G4, E flat 4
  start: { seconds: 0.32, notes: [{ at: 0, hz: 392 }, { at: 0.075, hz: 523.25 }] }, // G4, C5
  stop: { seconds: 0.34, notes: [{ at: 0, hz: 523.25 }, { at: 0.085, hz: 392 }] }, // C5, G4
}

/** One struck note: a quick, soft attack, then the higher overtones fade before the lower ones. */
function strike(hz, time) {
  if (time < 0) return 0
  const attack = Math.min(1, time / 0.006)
  const partial = (ratio, level, decay) => level * Math.exp(-time / decay) * Math.sin(2 * Math.PI * hz * ratio * time)
  return Math.sin((attack * Math.PI) / 2) ** 2 * (partial(1, 1, 0.11) + partial(2, 0.18, 0.05) + partial(4, 0.1, 0.02))
}

function render({ seconds, notes }) {
  const count = Math.round(seconds * RATE)
  const wave = Float64Array.from({ length: count }, (_, i) => {
    const time = i / RATE
    const fadeOut = Math.min(1, (seconds - time) / 0.06)
    return notes.reduce((sum, note) => sum + strike(note.hz, time - note.at), 0) * fadeOut
  })
  const loudest = wave.reduce((max, value) => Math.max(max, Math.abs(value)), 0)
  return wave.map((value) => (value / loudest) * PEAK)
}

/** 16-bit mono WAV */
function encodeWav(wave) {
  const data = Buffer.alloc(wave.length * 2)
  wave.forEach((value, i) => data.writeInt16LE(Math.round(value * 32767), i * 2))
  const header = Buffer.alloc(44)
  header.write('RIFF', 0, 'latin1')
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVEfmt ', 8, 'latin1')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // mono
  header.writeUInt32LE(RATE, 24)
  header.writeUInt32LE(RATE * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36, 'latin1')
  header.writeUInt32LE(data.length, 40)
  return Buffer.concat([header, data])
}

const folder = join(import.meta.dirname, '../resources/sounds')
mkdirSync(folder, { recursive: true })
for (const [name, sound] of Object.entries(SOUNDS)) {
  writeFileSync(join(folder, `${name}.wav`), encodeWav(render(sound)))
}
console.log(`wrote ${Object.keys(SOUNDS).length} sounds to ${folder}`)
