import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { qrcode } from 'vite-plugin-qrcode'
import { VitePWA } from 'vite-plugin-pwa'

// The website build (GitHub Pages, see .github/workflows/pages.yml) sets
// WEB_BUILD=1 and BASE_PATH=/<repository name>/. The Android build sets
// neither: it is served from the app's root and must not get a service
// worker, which could keep showing an old version after an APK update.
const webBuild = process.env.WEB_BUILD === '1'

// https://vite.dev/config/
export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  define: {
    // Which build this is, for the Android app's self-update
    // (src/platform/liveUpdate.ts). The website workflow sets APP_BUILD_ID.
    __BUILD_ID__: JSON.stringify(process.env.APP_BUILD_ID ?? `local-${Date.now()}`),
  },
  plugins: [
    react(),
    // qrcode: prints a QR code of the network address so the phone can scan it.
    qrcode(),
    VitePWA({
      disable: !webBuild,
      // A new version found when the app opens is switched to at once (the
      // page reloads itself, see src/main.tsx). Everything is saved as it
      // changes, so the reload loses nothing.
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Chess Repertoire',
        short_name: 'Repertoire',
        description: 'Build and train your chess opening repertoire.',
        display: 'standalone',
        background_color: '#1e1f22',
        theme_color: '#1e1f22',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Keep everything, including the Stockfish engine, for offline use.
        globPatterns: ['**/*.{js,css,html,svg,png,wasm}'],
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
      },
    }),
  ],
  server: {
    // Listen on the local network too, so the phone can open the app over Wi-Fi.
    host: true,
    port: 5173,
  },
})
