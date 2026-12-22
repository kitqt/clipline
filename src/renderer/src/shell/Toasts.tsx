import { CheckCircle, Info, Warning, WarningOctagon, X } from '@phosphor-icons/react'
import { Button, IconButton } from '@/components/ui'
import { useApp } from '@/lib/store'
import './Toasts.css'

const SIGNS = { info: Info, success: CheckCircle, warning: Warning, error: WarningOctagon }

export function Toasts() {
  const { toasts, dismissToast, runToast, openClip, settings } = useApp()
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((toast) => {
        const Sign = SIGNS[toast.tone]
        const show = (): void => {
          openClip(toast.clipId!)
          dismissToast(toast.id)
        }
        return (
          <div className="toast" data-tone={toast.tone} key={toast.id}>
            <Sign weight="fill" />
            <div className="toast-body">{toast.message}</div>
            {toast.action ? (
              <Button tone="quiet" onClick={() => runToast(toast)}>{toast.action.label}</Button>
            ) : toast.clipId && settings.setupComplete ? (
              <Button tone="quiet" onClick={show}>Show clip</Button>
            ) : null}
            <IconButton label="Dismiss" icon={<X />} onClick={() => dismissToast(toast.id)} />
          </div>
        )
      })}
    </div>
  )
}
