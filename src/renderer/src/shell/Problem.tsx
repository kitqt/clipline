import { Component, type ReactNode } from 'react'
import { Button, Empty } from '@/components/ui'

/** If one page breaks, the rest of the app keeps working. `resetKey` tries again when it changes. */
export class Problem extends Component<{ resetKey: string; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError = () => ({ failed: true })
  override componentDidUpdate(before: { resetKey: string }): void {
    if (before.resetKey !== this.props.resetKey && this.state.failed) this.setState({ failed: false })
  }
  override render(): ReactNode {
    if (!this.state.failed) return this.props.children
    return (
      <Empty title="This page stopped working" action={<Button tone="primary" onClick={() => location.reload()}>Reload</Button>}>
        Your clips are safe, and clipping goes on in the background. Reload the window to carry on.
      </Empty>
    )
  }
}
