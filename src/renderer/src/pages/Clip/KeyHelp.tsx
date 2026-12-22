import { Fragment } from 'react'
import { Keyboard } from '@phosphor-icons/react'
import { usePopover } from '@/components/Menu'
import { IconButton } from '@/components/ui'
import { useApp } from '@/lib/store'

type Row = [keys: string[], what: string]
const PLAYING: Row[] = [
  [['Space', 'K'], 'Play or pause'],
  [['←', '→'], 'Back or on by 5 seconds'],
  [['J', 'L'], 'Back or on by 10 seconds'],
  [[',', '.'], 'One picture back or on'],
  [['M'], 'Sound on or off'],
]
const ROWS = (command: string, redo: string): Record<'watch' | 'edit', Row[]> => ({
  watch: [
    ...PLAYING,
    [['↑', '↓'], 'Louder or quieter'],
    [['F'], 'Full screen'],
    [['P', 'N'], 'Previous or next clip'],
    [['E'], 'Edit'],
    [['Esc'], 'Back to the library'],
  ],
  edit: [
    ...PLAYING,
    [['S'], 'Split at the playhead'],
    [['I', 'O'], 'Start or end the part here'],
    [['Delete'], 'Take the part out, or bring it back'],
    [['+', '-'], 'Zoom the timeline'],
    [[`${command} Z`, redo], 'Undo or redo'],
    [['Esc'], 'Back to the clip'],
  ],
})

export function KeyHelp({ mode }: { mode: 'watch' | 'edit' }) {
  const mac = useApp().info.platform === 'darwin'
  const help = usePopover('Keyboard shortcuts', () => (
    <div className="clip-keys">
      <h2>Keyboard shortcuts</h2>
      <dl>
        {ROWS(mac ? '⌘' : 'Ctrl', mac ? '⇧ ⌘ Z' : 'Ctrl Y')[mode].map(([keys, what]) => (
          <Fragment key={what}>
            <dt>{what}</dt>
            <dd className="keycaps">{keys.map((key) => <kbd key={key}>{key}</kbd>)}</dd>
          </Fragment>
        ))}
      </dl>
    </div>
  ), 'end')
  return (
    <>
      <IconButton label="Keyboard shortcuts" icon={<Keyboard />} aria-haspopup="dialog" aria-expanded={help.isOpen} onClick={help.open} />
      {help.popover}
    </>
  )
}
