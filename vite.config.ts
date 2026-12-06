import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Listen on the local network too, so the phone can open the app over Wi-Fi.
    host: true,
    port: 5173,
  },
})
