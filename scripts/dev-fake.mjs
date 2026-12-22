// The whole app with the stand-in engine. A script, because setting a variable on the command line differs per system.
import { spawn } from 'node:child_process'

const child = spawn('npx electron-vite dev', { shell: true, stdio: 'inherit', env: { ...process.env, CLIPLINE_FAKE_ENGINE: '1' } })
child.on('exit', (code) => process.exit(code ?? 0))
