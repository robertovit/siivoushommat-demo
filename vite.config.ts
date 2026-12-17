import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      workbox: {
        // Google Fonts välimuistiin, jotta Roboto toimii myös ilman verkkoa
        runtimeCaching: [
          // 3D-kartan tiilet, fontit ja tiilikuvaus (OpenFreeMap): kerran haettu toimii ilman verkkoa
          {
            urlPattern: /^https:\/\/tiles\.openfreemap\.org\/planet$/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'map-tilejson',
              networkTimeoutSeconds: 4,
              expiration: { maxEntries: 4, maxAgeSeconds: 60 * 60 * 24 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/tiles\.openfreemap\.org\/.*/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'map-tiles',
              expiration: { maxEntries: 600, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts',
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      manifest: {
        name: 'Siivoushommat',
        short_name: 'Siivous',
        description: 'Porrassiivouksen työlista, kellotus ja päivän aikataulu',
        lang: 'fi',
        start_url: '.',
        display: 'standalone',
        background_color: '#001C43',
        theme_color: '#001C43',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  // MapLibre-kirjasto on oma laiskasti ladattava palansa (noin 280 kt gzip)
  build: { chunkSizeWarningLimit: 1100 },
  // Julkaisun aika näytetään Asetuksissa, jotta näkee onko uusin versio käytössä
  define: { __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  test: {
    environment: 'node',
    // Testit ovat src/-kansiossa
    dir: 'src',
  },
});
