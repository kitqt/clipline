import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { EncoderEffort, LayerSource } from '@shared/types'
import type { Quality } from '@shared/bitrate'
import { cropPixels, fitInside, lookSettings, needsFilters } from '../../src/main/engine/obs/effects'
import { encoderName, encoderOptions, encoderSettings, rankEncoders } from '../../src/main/engine/obs/encoders'
import { createLevelReader, toLevel, toLoudness } from '../../src/main/engine/obs/levels'
import { drawMask } from '../../src/main/engine/obs/mask'
import { placePreview } from '../../src/main/engine/obs/preview'
import {
  appSoundSpec, cameraSize, isAllowed, layerSpec, parseAudioApps, parseCameras, parseDevices, parseDisplays, parseWindows, soundSpec, toEngineColor,
} from '../../src/main/engine/obs/sources'

const main = () => 'MAIN'

describe('layer sources', () => {
  it('captures the main display through whatever id it has now', () => {
    const source: LayerSource = { kind: 'display', displayId: 'primary' }
    expect(layerSpec(source, 'darwin', main)).toEqual({ type: 'mac_screen_capture', settings: { type: 0, display_uuid: 'MAIN', show_cursor: true } })
    expect(layerSpec(source, 'win32', main)).toEqual({ type: 'monitor_capture', settings: { monitor_id: 'MAIN', capture_cursor: true } })
    expect(layerSpec(source, 'win32', () => null)).toBeNull()
  })
  it('does not look up the main display for another one', () => {
    const fail = () => { throw new Error('not needed') }
    expect(layerSpec({ kind: 'display', displayId: 'D2' }, 'win32', fail)?.settings['monitor_id']).toBe('D2')
  })
  it('captures windows without their sound', () => {
    expect(layerSpec({ kind: 'window', windowId: '42' }, 'darwin', main)?.settings).toMatchObject({ type: 1, window: 42 })
    expect(layerSpec({ kind: 'window', windowId: 'T:C:a.exe' }, 'win32', main)?.settings).toMatchObject({ window: 'T:C:a.exe', capture_audio: false })
  })
  it('follows the program on Windows, and reads pictures drawn by the graphics card', () => {
    expect(layerSpec({ kind: 'window', windowId: 'W' }, 'win32', main)).toEqual({
      type: 'window_capture', settings: { window: 'W', priority: 2, method: 2, cursor: true, capture_audio: false },
    })
  })
  it('captures games on Windows only', () => {
    expect(layerSpec({ kind: 'game', windowId: null }, 'darwin', main)).toBeNull()
    expect(layerSpec({ kind: 'game', windowId: null }, 'win32', main)?.settings).toMatchObject({ capture_mode: 'any_fullscreen' })
    expect(layerSpec({ kind: 'game', windowId: 'W' }, 'win32', main)?.settings).toMatchObject({ capture_mode: 'window', window: 'W' })
  })
  it('writes text in the same font the interface measures with, in the right colour', () => {
    const source: LayerSource = { kind: 'text', text: 'Hi', color: '#FF8000', fontSize: 71.6 }
    expect(layerSpec(source, 'darwin', main)?.settings).toEqual({
      text: 'Hi', font: { face: 'Helvetica', style: 'Regular', size: 72, flags: 0 }, color1: 0xff0080ff, color2: 0xff0080ff,
    })
    expect(layerSpec(source, 'win32', main)).toMatchObject({ type: 'text_gdiplus_v3', settings: { color: 0x0080ff } })
  })
  it('makes letters on Windows as large as on macOS, where a size means something else', () => {
    const source: LayerSource = { kind: 'text', text: 'Hi', color: '#FF8000', fontSize: 100 }
    expect(layerSpec(source, 'darwin', main)?.settings['font']).toMatchObject({ size: 100 })
    expect(layerSpec(source, 'win32', main)?.settings['font']).toEqual({ face: 'Arial', style: 'Regular', size: 112, flags: 0 })
  })
  it('leaves the mouse pointer out on request', () => {
    const display: LayerSource = { kind: 'display', displayId: 'primary' }
    expect(layerSpec(display, 'darwin', main, false)?.settings['show_cursor']).toBe(false)
    expect(layerSpec(display, 'win32', main, false)?.settings['capture_cursor']).toBe(false)
    expect(layerSpec({ kind: 'window', windowId: 'W' }, 'win32', main, false)?.settings['cursor']).toBe(false)
    expect(layerSpec({ kind: 'game', windowId: null }, 'win32', main, false)?.settings['capture_cursor']).toBe(false)
  })
  it('fills a layer with one solid colour', () =>
    expect(layerSpec({ kind: 'color', color: '#ff8000' }, 'win32', main)).toEqual({ type: 'color_source_v3', settings: { color: 0xff0080ff } }))
  it('records the sound of one program', () => {
    expect(appSoundSpec('com.game', 'darwin')).toEqual({ type: 'sck_audio_capture', settings: { type: 1, application: 'com.game' } })
    expect(appSoundSpec('game.exe', 'win32')).toEqual({ type: 'wasapi_process_output_capture', settings: { window: '::game.exe', priority: 2 } })
  })
  it('falls back to white for a colour it cannot read', () => expect(toEngineColor('red')).toBe(0xffffff))
  it('uses the default sound devices unless told otherwise', () => {
    expect(soundSpec('mic', null, 'darwin')).toEqual({ type: 'coreaudio_input_capture', settings: { device_id: 'default' } })
    expect(soundSpec('system', 'speakers', 'win32')).toEqual({ type: 'wasapi_output_capture', settings: { device_id: 'speakers' } })
  })
  it('knows which permission each source needs', () => {
    const none = { screen: false, microphone: false, camera: false }
    const allowed = (source: LayerSource, grants = none) => isAllowed(layerSpec(source, 'darwin', main)!, grants)
    expect(allowed({ kind: 'image', path: '/a.png' })).toBe(true)
    expect(allowed({ kind: 'window', windowId: '1' })).toBe(false)
    expect(allowed({ kind: 'window', windowId: '1' }, { ...none, screen: true })).toBe(true)
    expect(allowed({ kind: 'webcam', deviceId: '1' }, { ...none, screen: true })).toBe(false)
    expect(isAllowed(soundSpec('system', null, 'darwin'), none)).toBe(false)
    expect(isAllowed(soundSpec('mic', null, 'darwin'), { ...none, microphone: true })).toBe(true)
  })
})

describe('lists from the engine', () => {
  it('reads displays and finds the main one', () => {
    expect(parseDisplays([
      { name: ' ', value: ' ' },
      { name: 'Left: 1920x1080 @ -1920,0', value: 'L' },
      { name: 'Built-in: Retina: 1512x982 @ 0,0', value: 'B' },
      { name: 'Dell: 2560x1440 @ 0,0 (Primary Monitor)', value: 'P' },
    ])).toEqual([
      { id: 'L', name: 'Left', width: 1920, height: 1080, primary: false },
      { id: 'B', name: 'Built-in: Retina', width: 1512, height: 982, primary: true },
      { id: 'P', name: 'Dell', width: 2560, height: 1440, primary: true },
    ])
  })
  it('has a name for a display that Windows cannot name', () => {
    const names = [': 1920x1080 @ 0,0 (Primary Monitor)', '[OBS: Unknown]: 1024x768 @ 1920,0', 'Auto'].map((name) => ({ name, value: name }))
    expect(parseDisplays(names).map(({ name, primary }) => [name, primary])).toEqual([['Display', true], ['Display', false]])
  })
  it('lists only what can be chosen on Windows', () => {
    expect(parseWindows([
      { name: '', value: '' },
      { name: '[Select a window to capture]', value: '' },
      { name: '[helper.exe]: ', value: ':Hidden:helper.exe' },
      { name: '[explorer.exe]: C: #1', value: 'C#3A #221:CabinetWClass:explorer.exe' },
      { name: '[explorer.exe]: C: #1', value: 'C#3A #221:CabinetWClass:explorer.exe' },
    ])).toEqual([{ id: 'C#3A #221:CabinetWClass:explorer.exe', app: 'explorer', title: 'C: #1' }])
  })
  it('names cameras the way the engine expects them back', () => {
    const path = '\\\\?\\usb#vid_046d&pid_0825#22ab#{65e8773d}\\global'
    expect(parseCameras([{ id: `Cam: front:${path}`, description: 'Cam: front' }, { id: 'OBS Virtual Camera:', description: 'OBS Virtual Camera' }], 'win32')).toEqual([
      { id: `Cam#3A front:${path.replaceAll('#', '#22')}`, name: 'Cam: front' },
      { id: 'OBS Virtual Camera:', name: 'OBS Virtual Camera' },
    ])
    expect(parseCameras([{ id: '0x14:1#2', description: 'FaceTime' }], 'darwin')).toEqual([{ id: '0x14:1#2', name: 'FaceTime' }])
  })
  it('picks a wide camera picture, or leaves the choice to the camera', () => {
    const sizes = (...all: string[]) => cameraSize(all.map((value) => ({ name: value, value })))
    expect(sizes('640x480', '1920x1080', '640x360', '1280x720', '1280x960')).toEqual({ res_type: 1, resolution: '1280x720' })
    expect(sizes('640x480', '320x180', '')).toEqual({})
    expect(sizes()).toEqual({})
  })
  it('reads windows from both systems', () => {
    expect(parseWindows([
      { name: ' ', value: 0 },
      { name: '[Notes] Shopping [old]', value: 77 },
      { name: '[game.exe]: Level 1', value: 'Level 1:C:game.exe' },
    ])).toEqual([
      { id: '77', app: 'Notes', title: 'Shopping [old]' },
      { id: 'Level 1:C:game.exe', app: 'game', title: 'Level 1' },
    ])
  })
  it('lists every program with sound once', () => {
    expect(parseAudioApps([
      { name: '[Select a window to capture]', value: '' },
      { name: '[game.exe]: Level 1', value: 'Level 1:C:game.exe' },
      { name: '[Discord.exe]: Chat', value: 'Chat:D:Discord.exe' },
      { name: '[game.exe]: Level 2', value: 'Level 2:C:game.exe' },
    ], 'win32')).toEqual([{ id: 'Discord.exe', name: 'Discord' }, { id: 'game.exe', name: 'game' }])
    expect(parseAudioApps([{ name: ' ', value: ' ' }, { name: 'Music', value: 'com.apple.Music' }], 'darwin')).toEqual([{ id: 'com.apple.Music', name: 'Music' }])
  })
  it('leaves out the default device', () => {
    expect(parseDevices([{ id: 'default', description: 'Default' }, { id: 'x', description: 'Desk mic' }])).toEqual([{ id: 'x', name: 'Desk mic' }])
  })
})

describe('encoders', () => {
  const quality = (change: Partial<Quality> = {}): Quality =>
    ({ codec: 'h264', rateControl: 'cbr', level: 60, videoKbps: 4500, audioKbps: 128, audioTracks: 1, width: 1280, height: 720, fps: 60, rating: 'good', ...change })
  const APPLE = 'com.apple.videotoolbox.videoencoder.ave.avc'
  const types = (...args: Parameters<typeof rankEncoders>) => rankEncoders(...args).map((choice) => choice.type)
  const settings = (type: string, change: Partial<Quality> = {}, effort: EncoderEffort = 'balanced') =>
    encoderSettings(rankEncoders([type], quality(change).codec, type)[0]!, quality(change), effort)

  it('prefers graphics hardware and always ends with the processor', () => {
    expect(types(['obs_x264', 'obs_qsv11_v2', 'obs_nvenc_h264_tex'])).toEqual(['obs_nvenc_h264_tex', 'obs_qsv11_v2', 'obs_x264'])
    expect(rankEncoders([]).map(encoderName)).toEqual(['Processor (H.264)'])
  })
  it('tries the chosen one first, but only for the codec it writes', () => {
    const all = ['obs_nvenc_h264_tex', 'obs_nvenc_hevc_tex', 'obs_qsv11_hevc']
    expect(types(all, 'h264', 'obs_x264')).toEqual(['obs_x264', 'obs_nvenc_h264_tex'])
    expect(types(all, 'hevc', 'obs_qsv11_hevc')).toEqual(['obs_qsv11_hevc', 'obs_nvenc_hevc_tex', 'obs_nvenc_h264_tex', 'obs_x264'])
    expect(types(all, 'hevc', 'obs_x264')[0]).toBe('obs_nvenc_hevc_tex')
    expect(types(all, 'h264', 'gone')[0]).toBe('obs_nvenc_h264_tex')
    expect(types(all, 'av1')).toEqual(['obs_nvenc_h264_tex', 'obs_x264'])
  })
  it('offers what works live, in words people know', () => {
    expect(encoderOptions(['obs_x264', 'ffmpeg_aom_av1', 'av1_texture_amf', APPLE])).toEqual([
      { id: APPLE, name: 'Apple hardware', codec: 'h264', hardware: true },
      { id: 'av1_texture_amf', name: 'AMD graphics card', codec: 'av1', hardware: true },
      { id: 'obs_x264', name: 'Processor', codec: 'h264', hardware: false },
    ])
  })
  it('uses a constant rate and a key frame every second', () => {
    expect(settings('obs_x264')).toEqual({ rate_control: 'CBR', bitrate: 4500, keyint_sec: 1, profile: 'high', preset: 'veryfast' })
    expect(settings(APPLE)).toEqual({ rate_control: 'CBR', bitrate: 4500, keyint_sec: 1, profile: 'high' })
  })
  it('lets the rate vary the way each encoder calls it', () => {
    expect(settings(APPLE, { rateControl: 'vbr' })).toMatchObject({ rate_control: 'ABR', bitrate: 4500 })
    expect(settings('obs_nvenc_h264_tex', { rateControl: 'vbr' })).toMatchObject({ rate_control: 'VBR', bitrate: 4500, max_bitrate: 6750 })
    expect(settings('obs_qsv11_v2', { rateControl: 'vbr', videoKbps: 150_000 })).toMatchObject({ bitrate: 65_000, max_bitrate: 65_000 })
  })
  it('turns a level into the scale of each encoder', () => {
    const at = (type: string, name: string, change: Partial<Quality> = {}) => [1, 60, 100].map((level) => settings(type, { rateControl: 'quality', level, ...change })[name])
    expect(at('obs_x264', 'crf')).toEqual([45, 23, 8])
    expect(at(APPLE, 'quality')).toEqual([10, 57, 89])
    expect(at('h264_texture_amf', 'cqp')).toEqual([45, 23, 8])
    expect(at('obs_nvenc_av1_tex', 'cqp', { codec: 'av1' })).toEqual([56, 28, 10])
  })
  it('works harder or faster on request', () => {
    expect(settings('obs_x264', {}, 'speed')).toMatchObject({ preset: 'superfast' })
    expect(settings('obs_nvenc_h264_tex', {}, 'speed')).toMatchObject({ preset: 'p1', bf: 0 })
    expect(settings('obs_nvenc_h264_tex', {}, 'quality')).toMatchObject({ preset: 'p5', multipass: 'qres' })
    expect(settings('obs_qsv11_v2', {}, 'speed')).toMatchObject({ target_usage: 'TU7' })
  })
  it('leaves the graphics card to the game unless told otherwise', () => {
    // The engine turns all of these on by itself when they are not mentioned.
    expect(settings('obs_nvenc_h264_tex', {})).toMatchObject({ preset: 'p3', multipass: 'disabled', lookahead: false, adaptive_quantization: false })
    // The names that the encoder for recordings of another size reads
    expect(settings('obs_nvenc_h264_tex', {})).toMatchObject({ preset2: 'p3', psycho_aq: false })
    expect(settings('obs_nvenc_h264_tex', {}, 'quality')).toMatchObject({ lookahead: false, adaptive_quantization: true, psycho_aq: true })
    expect(settings('h264_texture_amf', {})).toMatchObject({ preset: 'balanced' })
    expect(settings('obs_qsv11_v2', {})).toMatchObject({ target_usage: 'TU6' })
  })
})

describe('looks', () => {
  it('cuts whole pixels and always leaves some', () => {
    expect(cropPixels({ width: 1000, height: 500 }, { left: 0.25, top: 0, right: 0.1, bottom: 0.5 })).toEqual({ left: 250, top: 0, right: 100, bottom: 250 })
    const { left, right } = cropPixels({ width: 100, height: 100 }, { left: 0.9, top: 0, right: 0.9, bottom: 0 })
    expect(left + right).toBe(98)
  })
  it('mirrors inside the same box, on any canvas size', () => {
    expect(fitInside({ x: 10, y: 20, width: 300, height: 200 }, { scale: 2, mirror: true })).toMatchObject({ pos: { x: 20, y: 40 }, scale: { x: -1, y: 1 }, bounds: { x: 600, y: 400 }, boundsType: 2 })
  })
  it('uses filters only for what needs them', () => {
    expect([{}, { mirror: true }, { opacity: 1, brightness: 0 }, { crop: { left: 0.1, top: 0, right: 0, bottom: 0 } }].map(needsFilters)).toEqual([false, false, false, false])
    expect([{ opacity: 0.9 }, { shape: 'circle' as const }, { saturation: -1 }].map(needsFilters)).toEqual([true, true, true])
  })
  it('removes a strong colour by its tint and a grey one by its exact shade', () => {
    const strong = lookSettings({ removeColor: { color: '#00ff00', strength: 0.4 } })
    const grey = lookSettings({ removeColor: { color: '#ffffff', strength: 0.4 } })
    expect([strong.chromaKey, strong.colorKey]).toEqual([expect.objectContaining({ key_color: 0x00ff00 }), null])
    expect([grey.chromaKey, grey.colorKey]).toEqual([null, expect.objectContaining({ key_color: 0xffffff })])
    expect(lookSettings({ opacity: 0.5 })).toEqual({ chromaKey: null, colorKey: null, color: { opacity: 50, brightness: 0, contrast: 0, saturation: 0 } })
  })
  it('draws a mask that is opaque inside the shape only', () => {
    const png = drawMask({ width: 40, height: 20 }, { x: 0, y: 0, width: 40, height: 20 }, 'circle')
    const start = png.indexOf('IDAT') + 4
    const rows = inflateSync(png.subarray(start, start + png.readUInt32BE(start - 8)))
    const alpha = (x: number, y: number) => rows[y * (1 + 40 * 4) + 1 + x * 4 + 3]
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([40, 20])
    expect([alpha(20, 10), alpha(12, 10), alpha(5, 10), alpha(11, 1), alpha(39, 19)]).toEqual([255, 255, 0, 0, 0])
  })
})

describe('sound levels', () => {
  it('maps decibels to 0..1', () => {
    expect([0, -30, -60, -65535, -Infinity, 6, NaN].map(toLevel)).toEqual([1, 0.5, 0, 0, 0, 1, 0])
  })
  it('keeps silence and full volume exact', () => expect([0, 1, 5].map(toLoudness)).toEqual([0, 1, 1]))
  it('reports about 15 times a second, without losing peaks in between', () => {
    let time = 0
    const sent: unknown[] = []
    const read = createLevelReader({ kindOf: (name) => (name === 'm' ? 'mic' : undefined), emit: (levels) => sent.push(levels), now: () => time })
    const loud = (db: number) => [{ sourceName: 'm', peak: [-65535, db] }, { sourceName: 'other', peak: [0, 0] }]
    read(loud(-30))
    time = 30
    read(loud(-6))
    time = 70
    read(loud(-60))
    expect(sent).toEqual([{ system: 0, mic: 0.5 }, { system: 0, mic: 0.9 }])
    for (time = 100; time < 1100; time += 10) read(loud(-(time % 60)))
    expect(sent.length).toBeLessThanOrEqual(17)
  })
  it('stays quiet while nothing changes', () => {
    let time = 0
    const sent: unknown[] = []
    const read = createLevelReader({ kindOf: () => 'mic', emit: (levels) => sent.push(levels), now: () => (time += 100) })
    for (let round = 0; round < 5; round++) read([{ sourceName: 'm', peak: [-65535] }])
    expect(sent).toHaveLength(1)
  })
})

describe('preview position', () => {
  const area = { x: 10, y: 20, width: 320, height: 180 }
  it('counts from the bottom in points on macOS', () => {
    expect(placePreview(area, { mac: true, zoom: 1, displayScale: 2, contentHeight: 700 })).toEqual({ x: 10, y: 500, width: 320, height: 180 })
  })
  it('counts from the top in real pixels on Windows', () => {
    expect(placePreview(area, { mac: false, zoom: 1.5, displayScale: 2, contentHeight: 700 })).toEqual({ x: 30, y: 60, width: 960, height: 540 })
  })
  it('never goes below zero', () => {
    expect(placePreview({ x: -5, y: 690, width: 0, height: 30 }, { mac: true, zoom: 1, displayScale: 1, contentHeight: 700 })).toEqual({ x: 0, y: 0, width: 1, height: 30 })
  })
})
