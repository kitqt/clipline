// Everything that is heard: the computer or single programs, and the microphone with its filters.
import type { AudioSettings, MicAudio, Platform } from '@shared/types'
import { Filters, Memory } from './filters'
import { toLoudness } from './levels'
import { FADER_LOG, type Osn, type OsnFader, type OsnInput, type OsnMeter } from './osn'
import { appSoundSpec, isAllowed, soundSpec, type Grants, type SoundKind, type SourceSpec } from './sources'

/** The engine plays sources on numbered channels. 0 is the picture, the last one is 63. */
const CHANNELS = { first: 1, last: 63 }
/** Bit masks of the sound tracks: 1 is everything, 2 the computer, 3 the microphone, as in shared/clips.ts */
const TRACKS: Record<SoundKind, number> = { system: 0b011, mic: 0b101 }

/** In the order they work in */
const MIC_FILTERS = {
  gain: 'gain_filter',
  noise: 'noise_suppress_filter_v2',
  gate: 'noise_gate_filter',
  compressor: 'compressor_filter',
  limiter: 'limiter_filter',
} as const
type MicFilter = keyof typeof MIC_FILTERS

/** Settings per filter; null = switched off. */
export function micSettings({ gainDb, noiseSuppression, gateDb, leveling }: MicAudio): Record<MicFilter, object | null> {
  return {
    gain: gainDb ? { db: gainDb } : null,
    noise: noiseSuppression ? { method: 'rnnoise' } : null,
    // It closes a little below where it opens, so that it does not flutter.
    gate: gateDb === null ? null : { open_threshold: gateDb, close_threshold: gateDb - 6, attack_time: 25, hold_time: 200, release_time: 150 },
    // Speech at -35, -20 and -6 dB comes out at about -25, -15 and -11 dB.
    compressor: leveling ? { ratio: 3, threshold: -28, attack_time: 6, release_time: 120, output_gain: 10 } : null,
    limiter: leveling ? { threshold: -3, release_time: 60 } : null,
  }
}

interface Sound {
  kind: SoundKind
  /** What the meters call it */
  name: string
  channel: number
  input: OsnInput
  fader: OsnFader
  meter: OsnMeter
  filters: Filters<MicFilter> | null
  memory: Memory
}

export interface SoundsOptions {
  osn: Osn
  platform: Platform
  types: readonly string[]
  log: (message: string, detail?: unknown) => void
}

export class Sounds {
  /** By what they record */
  private readonly sounds = new Map<string, Sound>()
  private made = 0

  constructor(private readonly options: SoundsOptions) {}

  kindOf(name: string): SoundKind | undefined {
    return [...this.sounds.values()].find((sound) => sound.name === name)?.kind
  }

  apply(audio: AudioSettings, grants: Grants): void {
    const wanted = new Map(this.wanted(audio).filter(({ spec }) => this.usable(spec, grants)).map((sound) => [keyOf(sound.spec), sound]))
    for (const key of [...this.sounds.keys()]) if (!wanted.has(key)) this.remove(key)
    for (const [key, { kind, spec }] of wanted) if (!this.sounds.has(key)) this.add(key, kind, spec)
    for (const sound of this.sounds.values()) this.adjust(sound, audio)
  }

  /** Muted means closed, so macOS does not show the microphone as in use. */
  private wanted({ system, mic }: AudioSettings): { kind: SoundKind; spec: SourceSpec }[] {
    const { platform } = this.options
    const heard = system.apps ? system.apps.map((app) => appSoundSpec(app, platform)) : [soundSpec('system', system.deviceId, platform)]
    return [
      ...(system.muted ? [] : heard.map((spec) => ({ kind: 'system' as const, spec }))),
      ...(mic.muted ? [] : [{ kind: 'mic' as const, spec: soundSpec('mic', mic.deviceId, platform) }]),
    ]
  }

  /** The engine quietly accepts source types it does not have, so check first. */
  private usable(spec: SourceSpec, grants: Grants): boolean {
    return this.options.types.includes(spec.type) && isAllowed(spec, grants)
  }

  /** Closes these, for the next `apply` to open them again. */
  forget(audio: AudioSettings, which: (spec: SourceSpec) => boolean): void {
    for (const { spec } of this.wanted(audio)) if (which(spec)) this.remove(keyOf(spec))
  }

  private add(key: string, kind: SoundKind, spec: SourceSpec): void {
    const { osn, log } = this.options
    try {
      const channel = this.freeChannel()
      const name = `${kind} sound ${++this.made}`
      const input = osn.InputFactory.create(spec.type, name, spec.settings)
      input.audioMixers = TRACKS[kind]
      const fader = osn.FaderFactory.create(FADER_LOG)
      fader.attach(input)
      const meter = osn.VolmeterFactory.create(FADER_LOG)
      meter.attach(input)
      const filters = kind === 'mic' ? this.createFilters(input, name) : null
      osn.Global.setOutputSource(channel, input)
      this.sounds.set(key, { kind, name, channel, input, fader, meter, filters, memory: new Memory({ delay: 0 }) })
    } catch (error) {
      log(`The ${kind} sound could not be recorded`, error)
    }
  }

  private createFilters(input: OsnInput, name: string): Filters<MicFilter> | null {
    try {
      return new Filters(this.options.osn, input, name, MIC_FILTERS)
    } catch (error) {
      this.options.log('The microphone is recorded without its filters', error)
      return null
    }
  }

  private freeChannel(): number {
    const used = [...this.sounds.values()].map(({ channel }) => channel)
    for (let channel = CHANNELS.first; channel <= CHANNELS.last; channel++) if (!used.includes(channel)) return channel
    throw new Error('Too many programs were chosen')
  }

  private adjust({ kind, input, fader, filters, memory }: Sound, { system, mic }: AudioSettings): void {
    memory.set('volume', toLoudness((kind === 'mic' ? mic : system).volume), (volume) => (fader.mul = volume))
    if (kind !== 'mic') return
    memory.set('delay', mic.delayMs, (ms) => (input.syncOffset = { sec: Math.floor(ms / 1000), nsec: (ms % 1000) * 1_000_000 }))
    if (filters) for (const [name, settings] of Object.entries(micSettings(mic))) filters.set(name as MicFilter, settings)
  }

  private remove(key: string): void {
    const sound = this.sounds.get(key)
    if (!sound) return
    this.sounds.delete(key)
    this.options.osn.Global.setOutputSource(sound.channel, null)
    sound.meter.detach()
    sound.meter.destroy()
    sound.fader.detach()
    sound.fader.destroy()
    sound.filters?.release()
    sound.input.release()
  }
}

const keyOf = (spec: SourceSpec): string => JSON.stringify(spec)
