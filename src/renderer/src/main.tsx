import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { prepareApi } from './lib/api'
import { playSounds } from './lib/sounds'
import { AppProvider } from './lib/store'
import './styles/tokens.css'

if (typeof __MOCK_API__ !== 'undefined' && __MOCK_API__) {
  document.documentElement.dataset['demo'] = 'true'
  await import('./styles/demo.css')
}
await prepareApi()
playSounds()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppProvider fallback={null}>
      <App />
    </AppProvider>
  </StrictMode>,
)
