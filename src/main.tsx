import '@fontsource-variable/funnel-display'
import '@fontsource-variable/funnel-sans'
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import { App } from './App'
import { applyTheme } from './state/store'
import { startSync } from './state/sync'
import './styles.css'

applyTheme()
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme)
void startSync()

// Left behind by the first version of the app.
if ('caches' in window) void caches.delete('or-planner-cache-v2')

function Root() {
  const [update, setUpdate] = useState<(() => void) | null>(null)
  useEffect(() => {
    const apply = registerSW({
      onNeedRefresh: () => setUpdate(() => () => void apply(true)),
      // An installed app can stay open for days, so look for updates now and then.
      onRegisteredSW: (_url, registration) => { if (registration) setInterval(() => { if (navigator.onLine) void registration.update() }, 3_600_000) },
    })
  }, [])
  return <App update={update} />
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>)
