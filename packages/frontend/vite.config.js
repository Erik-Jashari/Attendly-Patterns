import basicSsl from '@vitejs/plugin-basic-ssl'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// Installable app (PWA): students add Attendly to the home screen and scan from there.
// The service worker only caches the app's own files; /api is never cached (attendance must be live).
const pwa = VitePWA({
  registerType: 'autoUpdate',
  includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
  manifest: {
    name: 'Attendly UBT',
    short_name: 'Attendly',
    description: 'Prezenca digjitale me kod QR për UBT',
    lang: 'sq',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#f9f7f7',
    theme_color: '#112d4e',
    icons: [
      { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
      { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
      { src: 'maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  },
  workbox: {
    globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
    // Links into the API (Microsoft/Google login, the API docs) and the laptop helper must reach the server, not the app shell.
    navigateFallbackDenylist: [/^\/api\//, /\.exe$/],
    // The chart libraries are large; still precache them so the app opens offline.
    maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
  },
})

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // `npm run dev:phone`: reachable from the local network, over HTTPS because
  // browsers only open the camera on HTTPS (or localhost).
  const phone = mode === 'phone'

  return {
    plugins: [react(), pwa, phone && basicSsl()],
    server: {
      host: phone,
      // xfwd: tells the backend the real client IP (rate limits, audit log).
      proxy: { '/api': { target: 'http://localhost:3000', xfwd: true } },
    },
  }
})
