import { useId, type ReactNode } from 'react'
import { Hash } from '@phosphor-icons/react'
import type { DiscordServer } from '@shared/types'
import { problemWords } from '@/lib/servers'
import './ServerList.css'

/** Servers with their clips channel. With `onChange` one of them can be chosen, unless it takes no clips right now. */
export function ServerList({ label, servers, value, onChange, children }: {
  label: string
  servers: DiscordServer[]
  value: string | null
  onChange?: (serverId: string) => void
  /** What stands at the end of a line */
  children?: (server: DiscordServer) => ReactNode
}) {
  const group = useId()
  return (
    <div className="servers" role={onChange ? 'radiogroup' : 'group'} aria-label={label}>
      {servers.map((server) => {
        const { id, name, channel, problem } = server
        const Name = onChange ? 'label' : 'div'
        return (
          <div className="server" key={id}>
            <Name className="server-name">
              {onChange ? (
                <input
                  type="radio" name={group} checked={id === value} disabled={!!problem && id !== value} aria-describedby={problem ? `${group}${id}` : undefined}
                  onChange={() => onChange(id)}
                />
              ) : <Hash aria-hidden="true" />}
              <span>
                <strong>{name}</strong>
                {channel && <span>#{channel}</span>}
              </span>
            </Name>
            {children?.(server)}
            {problem && <p id={`${group}${id}`}>{problemWords(problem)}</p>}
          </div>
        )
      })}
    </div>
  )
}
