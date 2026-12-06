import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { qrcode } from 'vite-plugin-qrcode'

// https://vite.dev/config/
export default defineConfig({
  // qrcode: prints a QR code of the network address so the phone can scan it.
  plugins: [react(), qrcode()],
  server: {
    // Listen on the local network too, so the phone can open the app over Wi-Fi.
    host: true,
    port: 5173,
  },
})
