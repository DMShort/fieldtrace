import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'

// Licence public key (from `tools/fieldtrace-admin.mjs keygen`) is baked into the build.
const keyFile = resolve(__dirname, '../licence-public-key.txt')
const licencePublicKey = process.env.LICENCE_PUBLIC_KEY ?? (existsSync(keyFile) ? readFileSync(keyFile, 'utf8').trim() : '')

// The installed app keeps every built file on the device, so all of it (3D view, PDFs, imports)
// works with no signal. Each build gets its own service-worker version, so phones pick up updates.
function offlineApp(): Plugin {
  let outDir = 'dist'
  return {
    name: 'fieldtrace-offline-app',
    apply: 'build',
    configResolved(c) { outDir = c.build.outDir },
    closeBundle() {
      const dist = resolve(__dirname, outDir)
      const assets = readdirSync(resolve(dist, 'assets')).filter((f) => !f.endsWith('.map')).map((f) => `/assets/${f}`).sort()
      const version = createHash('sha256').update(assets.join('\n')).digest('hex').slice(0, 12)
      const sw = resolve(dist, 'sw.js')
      writeFileSync(sw, readFileSync(sw, 'utf8')
        .replace("const SHELL = 'ft-shell-v1';", `const SHELL = 'ft-shell-${version}';`)
        .replace('const PRECACHE = [];', `const PRECACHE = ${JSON.stringify(assets)};`))
    },
  }
}

export default defineConfig({
  plugins: [react(), offlineApp()],
  define: { __LICENCE_PUBLIC_KEY__: JSON.stringify(licencePublicKey) },
})
