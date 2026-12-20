import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import Connect from './pages/Connect.tsx'
import { loadConfig } from './lib/config'
import { initSupabase } from './lib/supabase'
import { listenForInstall, listenForUpdates } from './lib/install'

const root = createRoot(document.getElementById('root')!)

// Invite / password-reset links arrive with tokens in the URL hash. Remember what kind of link it
// was (the sign-in library clears the hash) and make sure it lands on the set-password page.
if (/[#&]type=(invite|recovery)/.test(location.hash)) {
  sessionStorage.setItem('ft.authHash', location.hash)
  if (location.pathname !== '/set-password') history.replaceState(null, '', '/set-password' + location.hash)
}

// Keep the app on the device so it opens with no signal (built app only).
listenForInstall()
if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').then(listenForUpdates).catch(() => {}) })
}

loadConfig().then((config) => {
  if (!config) {
    // Self-hosted first run with no config.json: ask where the database is.
    root.render(<StrictMode><Connect /></StrictMode>)
    return
  }
  initSupabase(config)
  // Windows app: check in with the launcher so it knows this window is still open.
  if (config.mode === 'local') {
    const ping = () => { fetch(`${config.supabaseUrl}/local/v1/ping`, { method: 'POST', keepalive: true }).catch(() => {}) }
    ping(); setInterval(ping, 30_000)
    document.addEventListener('visibilitychange', () => { if (!document.hidden) ping() })
  }
  root.render(<StrictMode><App /></StrictMode>)
})
