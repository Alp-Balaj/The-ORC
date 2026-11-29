import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@xterm/xterm/css/xterm.css'
import './app.css'
import { initTheme } from './lib/theme'
import { initBackground } from './lib/background'
import { App } from './App'
import { ErrorBoundary } from './components/ErrorBoundary'

initTheme()
initBackground()

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
)

// Links in rendered text never navigate the app window: send them to the system browser.
document.addEventListener('click', (e) => {
  const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
  if (!a || a.getAttribute('href')?.startsWith('#')) return
  e.preventDefault()
  void window.orc.openExternal(a.href)
})
