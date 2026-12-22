import { defineConfig } from '@playwright/test'

// Drives the real built app with the stand-in engine and a pretend Discord. No browser download needed.
export default defineConfig({
  testDir: '.',
  timeout: 60_000,
  // Every test starts its own copy of the app with its own data folder.
  fullyParallel: true,
  workers: 3,
  reporter: 'list',
  outputDir: '../../test-results',
})
