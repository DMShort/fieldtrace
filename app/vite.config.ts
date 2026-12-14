import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Licence public key (from `tools/fieldtrace-admin.mjs keygen`) is baked into the build.
const keyFile = resolve(__dirname, '../licence-public-key.txt')
const licencePublicKey = process.env.LICENCE_PUBLIC_KEY ?? (existsSync(keyFile) ? readFileSync(keyFile, 'utf8').trim() : '')

export default defineConfig({
  plugins: [react()],
  define: { __LICENCE_PUBLIC_KEY__: JSON.stringify(licencePublicKey) },
})
