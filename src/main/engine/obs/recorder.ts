// The files: the rolling buffer that clips come from, recordings, and the encoders behind both.
import { accessSync, constants, existsSync, mkdirSync, realpathSync } from 'node:fs'
import { basename, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { KEYFRAME_SEC, longestClipSec, type Quality } from '@shared/bitrate'
import type { EngineConfig } from '../../contracts'
import { encoderName, encoderSettings, rankEncoders, type EncoderChoice } from './encoders'
import type { Osn, OsnEncoder, OsnOutput, OsnRecording, OsnReplay, OsnVideo } from './osn'
import { FILE_TIME, fileName, OutputError, saveLimitMs, SignalWaiter } from './outputs'

const CLIP = 'Clip'
const RECORDING = 'Recording'
const START_LIMIT_MS = 10_000
/** When a failed clip ends the buffer as well, the engine says so right after the error. */
const BUFFER_END_MS = 1_000
/** A long recording takes a while to finish writing. */
const FINISH_LIMIT_MS = 60_000
/** Everything together, then the computer and the microphone apart, as in shared/clips.ts. Players show these names. */
const TRACKS = ['All sound', 'Computer sound', 'Microphone']

/** An encoder with the recording that uses it. The buffer borrows the encoder of such a pair. */
interface Writer {
  quality: Quality
  choice: EncoderChoice
  encoder: OsnEncoder
  recording: OsnRecording
}

export interface RecorderOptions {
  osn: Osn
  video: OsnVideo
  log: (message: string, detail?: unknown) => void
  /** An output stopped although nobody asked it to */
  onFailure: (reason: string) => void
  now: () => number
  /** In bytes */
  memory: number
}

export class Recorder {
  private readonly types: string[]
  private readonly soundRates: number[]
  private readonly replaySignals: SignalWaiter
  private readonly recordingSignals: SignalWaiter
  /** Encoders that did not work with the current settings */
  private readonly refused = new Set<string>()

  private config: EngineConfig | null = null
  private clips: Writer | null = null
  /** The same as `clips` unless recordings have a quality of their own */
  private recordings: Writer | null = null
  private replay: OsnReplay | null = null
  private buffering = false
  private recordingNow = false
  private made = 0

  constructor(private readonly options: RecorderOptions) {
    const { osn, onFailure } = options
    this.types = osn.VideoEncoderFactory.types()
    this.soundRates = osn.AudioTrackFactory.audioBitrates
    this.replaySignals = new SignalWaiter(CLIP, onFailure)
    this.recordingSignals = new SignalWaiter(RECORDING, onFailure)
  }

  get active(): boolean {
    return this.buffering || this.recordingNow
  }

  get encoder(): string {
    return encoderName(this.clips!.choice)
  }

  /** Lets go of the encoders, which hold on to the size of the picture. */
  destroy(): void {
    const { osn } = this.options
    if (this.replay) osn.AdvancedReplayBufferFactory.destroy(this.replay)
    for (const writer of new Set([this.clips, this.recordings])) if (writer) this.destroyWriter(writer)
    this.replay = this.clips = this.recordings = null
  }

  configure(config: EngineConfig): void {
    this.destroy()
    this.refused.clear()
    this.config = config
    this.createClips()
    if (this.separate) this.createRecordings()
  }

  /** Recordings need an encoder of their own only when they are to look different. */
  private get separate(): boolean {
    const { quality, recordingQuality } = this.config!
    return !!recordingQuality && JSON.stringify(recordingQuality) !== JSON.stringify(quality)
  }

  private createClips(): void {
    const { quality, recordingFormat } = this.config!
    this.clips = this.createWriter(quality, this.separate ? 'mp4' : recordingFormat)
    if (!this.separate) this.recordings = this.clips
    this.replay = this.createReplay(this.clips.recording, this.clips.recording.path)
  }

  private createRecordings(): void {
    this.recordings = this.createWriter(this.config!.recordingQuality!, this.config!.recordingFormat)
  }

  private createWriter(quality: Quality, format: string): Writer {
    const { osn } = this.options
    const { quality: clips, effort, saveFolder } = this.config!
    const choice = this.ranked(quality)[0]!
    const resized = quality.width !== clips.width || quality.height !== clips.height
    const type = resized && choice.resizing && this.types.includes(choice.resizing) ? choice.resizing : choice.type
    const encoder = osn.VideoEncoderFactory.create(type, `video ${++this.made}`, encoderSettings(choice, quality, effort))
    const recording = this.prepare(osn.AdvancedRecordingFactory.create(), usableFolder(saveFolder), RECORDING, quality, format, this.recordingSignals)
    recording.useStreamEncoders = false
    recording.videoEncoder = encoder
    if (resized) Object.assign(recording, { rescaling: true, outputWidth: quality.width, outputHeight: quality.height })
    return { quality, choice, encoder, recording }
  }

  private destroyWriter({ encoder, recording }: Writer): void {
    this.options.osn.AdvancedRecordingFactory.destroy(recording)
    encoder.release()
  }

  private ranked({ codec }: Quality): EncoderChoice[] {
    return rankEncoders(this.types, codec, this.config!.encoder).filter(({ type }) => !this.refused.has(type))
  }

  private prepare<T extends OsnOutput>(output: T, folder: string, prefix: string, { audioTracks }: Quality, format: string, signals: SignalWaiter): T {
    return Object.assign(output, {
      path: folder, format, prefix, suffix: '', fileFormat: FILE_TIME, overwrite: false, noSpace: false,
      muxerSettings: '', mixer: 2 ** audioTracks - 1, video: this.options.video,
      signalHandler: signals.receive.bind(signals),
    })
  }

  private createReplay(recording: OsnRecording, folder: string): OsnReplay {
    const { quality, clipLengthSec } = this.config!
    const replay = this.prepare(this.options.osn.AdvancedReplayBufferFactory.create(), folder, CLIP, quality, 'mp4', this.replaySignals)
    const fits = longestClipSec(quality, this.options.memory)
    if (fits < clipLengthSec) this.options.log(`Clips are at most ${fits} s long at this quality, because more does not fit into the memory`)
    // The buffer drops whole seconds, so without the extra one clips come out short.
    replay.duration = Math.min(clipLengthSec + KEYFRAME_SEC, fits)
    replay.recording = recording
    // Shares the recording's encoder all the same, but lifts a 512 MB limit that cuts long clips short.
    replay.usesStream = true
    return replay
  }

  /** The engine makes the sound encoders when an output starts, from what is set at that moment. */
  private setTracks({ audioKbps, audioTracks }: Quality): void {
    const { AudioTrackFactory } = this.options.osn
    const kbps = this.soundRates.filter((rate) => rate <= audioKbps).at(-1) ?? this.soundRates[0] ?? audioKbps
    for (let index = 0; index < audioTracks; index++) AudioTrackFactory.setAtIndex(AudioTrackFactory.create(kbps, TRACKS[index]!), index + 1)
  }

  /** Starts an output. When its encoder refuses to work, moves on to the next best one. */
  private async startOutput(kind: 'clips' | 'recordings', pick: () => OsnOutput, signals: SignalWaiter): Promise<void> {
    for (;;) {
      const { quality, choice } = this[kind]!
      this.setTracks(quality)
      try {
        return await signals.request(() => pick().start(), 'start', START_LIMIT_MS)
      } catch (error) {
        const borrowed = this.clips === this.recordings && this.active
        if (!(error instanceof OutputError) || borrowed || this.ranked(quality).length < 2) throw error
        this.refused.add(choice.type)
        this.options.log(`${encoderName(choice)} did not work; trying ${encoderName(this.ranked(quality)[0]!)}`, error)
        this.replaceWriter(kind)
      }
    }
  }

  private replaceWriter(kind: 'clips' | 'recordings'): void {
    if (kind === 'recordings' && this.separate) {
      this.destroyWriter(this.recordings!)
      this.createRecordings()
      return
    }
    this.options.osn.AdvancedReplayBufferFactory.destroy(this.replay!)
    this.destroyWriter(this.clips!)
    this.createClips()
  }

  /* ---------- Clips ---------- */

  async startBuffer(): Promise<void> {
    if (this.buffering) return
    usableFolder(this.config!.saveFolder)
    await this.beginBuffer()
  }

  private async beginBuffer(): Promise<void> {
    await this.startOutput('clips', () => this.replay!, this.replaySignals)
    this.buffering = true
  }

  async stopBuffer(): Promise<void> {
    if (!this.buffering) return
    this.buffering = false
    await this.replaySignals.request(() => this.replay!.stop(), 'stop', START_LIMIT_MS)
  }

  async saveBuffer(): Promise<string> {
    if (!this.buffering) throw new Error('The buffer is not running')
    await this.freeClipName()
    const replay = this.replay!
    try {
      await this.replaySignals.request(() => replay.save(), 'wrote', saveLimitMs(this.config!))
    } catch (error) {
      if (error instanceof OutputError && (await this.bufferEnded(error))) await this.restartBuffer()
      throw error
    }
    return this.finishedFile(replay)
  }

  /** A clip that cannot be written ends the buffer as well, unless the program that writes it never ran. */
  private async bufferEnded({ signal }: OutputError): Promise<boolean> {
    return signal === 'stop' || this.replaySignals.request(() => undefined, 'stop', BUFFER_END_MS).then(() => true, () => false)
  }

  /**
   * Begins the buffer again without touching a recording. It has to be a new one: the old one keeps its pictures after a
   * failure and would mix them into the next clip.
   */
  private async restartBuffer(): Promise<void> {
    this.buffering = false
    try {
      const old = this.replay!
      // The same folder, unchecked: it may well be the reason for the failure, and the buffer needs it only for the next clip.
      const folder = old.path
      this.options.osn.AdvancedReplayBufferFactory.destroy(old)
      this.replay = this.createReplay(this.clips!.recording, folder)
      await this.beginBuffer()
    } catch (error) {
      this.options.log('The buffer did not start again after a failed clip', error)
      // The answer about the clip has to get out first, because this restarts the engine.
      setImmediate(() => this.options.onFailure('The buffer ended with a clip that could not be saved'))
    }
  }

  /** The engine names a clip after the second it is saved in and silently replaces a file with that name. */
  private async freeClipName(): Promise<void> {
    const { saveFolder } = this.config!
    for (;;) {
      const at = this.options.now()
      if (![at, at + 1000].some((time) => existsSync(join(saveFolder, fileName(CLIP, time))))) return
      await sleep(1000 - (at % 1000) + 1)
    }
  }

  /* ---------- Recordings ---------- */

  async startRecording(): Promise<void> {
    if (this.recordingNow) return
    usableFolder(this.config!.saveFolder)
    await this.startOutput('recordings', () => this.recordings!.recording, this.recordingSignals)
    this.recordingNow = true
  }

  async stopRecording(): Promise<string> {
    if (!this.recordingNow) throw new Error('No recording is running')
    this.recordingNow = false
    const { recording } = this.recordings!
    // "wrote" comes after "stop".
    await this.recordingSignals.request(() => recording.stop(), 'wrote', FINISH_LIMIT_MS, true)
    return this.finishedFile(recording)
  }

  /** The engine was given the folder's real location; answer with the one the person chose. */
  private finishedFile(output: OsnOutput): string {
    const file = output.lastFile()
    if (!file) throw new Error('The engine did not say where the file is')
    return join(this.config!.saveFolder, basename(file))
  }

  /** Finishes the files. */
  async stop(): Promise<void> {
    const { log } = this.options
    if (this.recordingNow) await this.stopRecording().catch((error) => log('The recording did not end cleanly', error))
    if (this.buffering) await this.stopBuffer().catch((error) => log('The buffer did not end cleanly', error))
  }
}

/** The engine refuses folders behind a link, and reports a missing one only as an unknown error. */
export function usableFolder(folder: string): string {
  // Windows refuses to create the top of a drive, although it exists.
  if (!existsSync(folder)) mkdirSync(folder, { recursive: true })
  accessSync(folder, constants.W_OK)
  return realpathSync(folder)
}
