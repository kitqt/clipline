import type { Bridge } from '@shared/ipc'

declare global {
  /** True only in vite.mock.config.ts and tests */
  const __MOCK_API__: boolean | undefined
  interface Window {
    clipline?: Bridge
  }
}
export {}
