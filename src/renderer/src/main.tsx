import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@xterm/xterm/css/xterm.css'
import './app.css'
import { initTheme } from './lib/theme'
import { initBackground } from './lib/background'
import { App } from './App'
import { ErrorBoundary } from './components/ErrorBoundary'

// "ResizeObserver loop completed with undelivered notifications" is a benign browser notice
// (React Flow / layout settling while a panel is dragged), not a failure: keep it out of the console.
window.addEventListener('error', (e) => {
  if (/ResizeObserver loop/.test(e.message)) {
    e.preventDefault()
    e.stopImmediatePropagation()
  }
})

initTheme()
initBackground()

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
)
