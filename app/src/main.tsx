import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import Connect from './pages/Connect.tsx'
import { loadConfig } from './lib/config'
import { initSupabase } from './lib/supabase'

const root = createRoot(document.getElementById('root')!)

loadConfig().then((config) => {
  if (!config) {
    // Self-hosted first run with no config.json: ask where the database is.
    root.render(<StrictMode><Connect /></StrictMode>)
    return
  }
  initSupabase(config)
  root.render(<StrictMode><App /></StrictMode>)
})
