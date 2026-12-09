import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { securityHeaders } from './security-headers.js';

// The API is reached through a same-origin proxy so the refresh cookie stays first-party
// (SameSite=Strict, path /api/v1/auth). In production the web app and API share a site.
const apiTarget = process.env.API_PROXY_TARGET ?? 'http://localhost:4000';
const proxy = { '/api': { target: apiTarget, changeOrigin: false } };

/**
 * PWA (docs/phase-1/04-security-privacy.md §10.8). The service worker precaches the app shell only
 * (HTML, JS, CSS, fonts, icons). It has NO runtime caching: /api/* requests, files and signed URLs always
 * go to the network and are never stored in Cache Storage. New versions wait for the person to choose
 * "Reload" (registerType: 'prompt').
 */
const pwa = VitePWA({
  registerType: 'prompt',
  injectRegister: false,
  includeAssets: ['favicon.svg', 'robots.txt', 'icons/apple-touch-icon.png'],
  manifest: {
    name: 'Allergy School',
    short_name: 'Allergy School',
    description: 'Student allergy plans, emergency mode, cafeteria checks and training for schools.',
    lang: 'en',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#F4F6F9',
    theme_color: '#0A1628',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  },
  workbox: {
    globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
    navigateFallback: '/index.html',
    // Never answer API, docs or storage paths from the shell.
    navigateFallbackDenylist: [/^\/api\//],
    runtimeCaching: [],
    cleanupOutdatedCaches: true,
    clientsClaim: false,
    skipWaiting: false,
    maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
  },
  devOptions: { enabled: false },
});

export default defineConfig({
  plugins: [react(), tailwindcss(), pwa],
  server: { port: 5173, strictPort: true, proxy },
  // The preview server sends the production security headers, so e2e runs under the real CSP.
  preview: { port: 4173, strictPort: true, proxy, headers: securityHeaders() },
  build: {
    sourcemap: true,
    rolldownOptions: {
      output: {
        // Long-lived vendor chunks cache across app releases.
        codeSplitting: {
          groups: [
            {
              name: 'react',
              test: /node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/,
            },
            { name: 'vendor', test: /node_modules[\\/]/ },
          ],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{js,jsx}'],
    setupFiles: ['./src/test/setup.js'],
    css: false,
  },
});
