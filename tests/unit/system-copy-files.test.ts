import { describe, expect, it, vi } from 'vitest'
import { createCopyFiles } from '../../src/main/system/copyFiles'
import type { Platform } from '@shared/types'

function setup(platform: Platform, run = vi.fn(async () => undefined as unknown)) {
  const writeBuffer = vi.fn<(format: string, data: Buffer) => void>()
  const logged: unknown[] = []
  const copy = createCopyFiles({ platform, clipboard: { writeBuffer }, run, log: (...all) => logged.push(all) })
  return { copy, run, writeBuffer, logged }
}

describe('on a Mac', () => {
  it('hands over every file, whatever is in its name', async () => {
    const { copy, run, writeBuffer } = setup('darwin')
    await copy(['/Clips/One & <two>.mp4', '/Clips/Zoë.mp4'])
    const [format, data] = writeBuffer.mock.calls[0]!
    expect(format).toBe('NSFilenamesPboardType')
    expect(data.toString()).toContain('<array><string>/Clips/One &amp; &lt;two&gt;.mp4</string><string>/Clips/Zoë.mp4</string></array>')
    expect(run).not.toHaveBeenCalled()
  })
})

describe('on Windows', () => {
  it('never puts a file name into the command itself', async () => {
    const { copy, run, writeBuffer } = setup('win32')
    const files = ["C:\\Clips\\it's $(calc); `n [1].mp4", 'C:\\Clips\\Zoë.mp4']
    await copy(files)
    const [program, args, env] = run.mock.calls[0] as unknown as [string, string[], NodeJS.ProcessEnv]
    expect(program).toMatch(/WindowsPowerShell.v1\.0.powershell\.exe$/)
    expect(args.join(' ')).not.toMatch(/calc|Clips/)
    expect(args.join(' ')).toContain('Set-Clipboard -LiteralPath')
    expect(env['CLIPLINE_FILES']!.split('|')).toEqual(files)
    expect(writeBuffer).not.toHaveBeenCalled()
  })

  it('says so when there are more names than Windows can pass on', async () => {
    const { copy, run } = setup('win32')
    await expect(copy(Array.from({ length: 400 }, (_, i) => `C:\\Clips\\${'x'.repeat(90)}${i}.mp4`))).rejects.toMatchObject({ code: 'too_many' })
    expect(run).not.toHaveBeenCalled()
  })
})

it('does nothing without files, so the clipboard keeps what it has', async () => {
  const { copy, writeBuffer } = setup('darwin')
  await copy([])
  expect(writeBuffer).not.toHaveBeenCalled()
})

it('explains a failure in plain words and logs the reason', async () => {
  const { copy, logged } = setup('win32', vi.fn(async () => { throw new Error('Set-Clipboard : access denied') }))
  await expect(copy(['C:\\a.mp4'])).rejects.toMatchObject({ code: 'copy_failed', message: expect.not.stringContaining('Set-Clipboard') })
  expect(logged).toHaveLength(1)
})
