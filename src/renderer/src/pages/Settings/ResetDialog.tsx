import { ArrowRight } from '@phosphor-icons/react'
import { Button, Dialog } from '@/components/ui'
import { call } from '@/lib/api'
import { useApp } from '@/lib/store'
import { ENTRIES, say } from './catalog'
import { useData } from './data'
import { inWords, type Key } from './values'

/** Asks before several settings go back at once, and shows exactly which ones. */
export function ResetDialog({ title, keys, onClose }: { title: string; keys: Key[]; onClose: () => void }) {
  const { attempt } = useApp()
  const { about, now, defaults, reset } = useData()
  const apply = async (): Promise<void> => {
    onClose()
    await attempt(async () => {
      await call('settings:backUp')
      reset(keys)
    })
  }
  const rows = ENTRIES.flatMap((entry) => {
    const own = (entry.keys ?? []).filter((key) => keys.includes(key))
    const words = (values: typeof now): string => own.map((key) => inWords(values, key, about.platform)).join(', ')
    return own.length ? [{ id: entry.id, name: say(entry.title, about), from: words(now), to: words(defaults) }] : []
  })
  return (
    <Dialog
      title={title} onClose={onClose}
      actions={
        <>
          <Button data-autofocus="" onClick={onClose}>Cancel</Button>
          <Button tone="danger" onClick={() => void apply()}>{rows.length === 1 ? 'Reset 1 setting' : `Reset ${rows.length} settings`}</Button>
        </>
      }
    >
      <p>This goes back to what a new installation starts with. Clips, scenes and your Discord sign-in stay. A copy of how it is now is kept under Appearance & app.</p>
      <ul className="set-reset">
        {rows.map(({ id, name, from, to }) => (
          <li key={id}>
            <span>{name}</span>
            <span className="set-cut">{from}</span>
            <ArrowRight aria-label="becomes" />
            <span className="set-cut">{to}</span>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
