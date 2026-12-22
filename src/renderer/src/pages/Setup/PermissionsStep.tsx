import { CheckCircle, Monitor } from '@phosphor-icons/react'
import { Button } from '@/components/ui'
import { useApp } from '@/lib/store'
import { allowed, type PermissionAccess } from '@/lib/usePermissions'
import { Step, type StepNav } from './Step'

export function PermissionsStep({ nav, access }: { nav: StepNav; access: PermissionAccess }) {
  const { info } = useApp()
  const { state, asking, asked, request, openSettings } = access
  const ok = allowed(state, 'screen')
  const denied = !ok && (state?.screen === 'denied' || asked.has('screen'))
  return (
    <Step
      nav={nav}
      title={`Let ${info.name} see your screen`}
      intro={<p>Your Mac asks before any app can record. Clips stay on this computer unless you choose to share them.</p>}
      next={ok ? {} : denied ? { label: 'Continue without it', secondary: true } : { disabled: true }}
    >
      <section className="setup-panel">
        <div className="setup-line">
          <Monitor size={20} />
          <div>
            <h2>Screen recording</h2>
            <p>Needed. Without it there’s nothing to make clips from.</p>
          </div>
          <div role="status">
            {ok ? (
              <span className="setup-ok"><CheckCircle weight="fill" />Allowed</span>
            ) : denied ? (
              <Button tone="primary" onClick={() => openSettings('screen')}>Open System Settings</Button>
            ) : (
              <Button tone="primary" disabled={!state || asking !== null} onClick={() => void request('screen')}>{asking ? 'Waiting for your answer' : 'Allow'}</Button>
            )}
          </div>
        </div>
        {!ok && !denied && (
          <ol className="setup-todo">
            <li>Your Mac asks about {info.name}. Choose Open System Settings in that message.</li>
            <li>Turn on {info.name} in the list.</li>
            <li>If your Mac wants to close and reopen {info.name}, let it. You come back to this step.</li>
          </ol>
        )}
        {denied && (
          <ol className="setup-todo">
            <li>Open System Settings and find Screen Recording.</li>
            <li>Turn on {info.name} in the list, even if you did so before. Then come back here.</li>
            <li>Already turned it on? Quit {info.name} with Command+Q and open it again. Macs often need that. Your choices are kept.</li>
          </ol>
        )}
      </section>
    </Step>
  )
}
