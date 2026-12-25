import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiPort = process.env.API_PORT || '8787';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
    sourcemap: false,
    // Older Android WebViews / vendor browsers fail silently on newer syntax, which shows up as a blank dark page.
    target: ['es2019', 'chrome70', 'safari13'],
  },
  // Classic worker: Chromium < 80 has no module-worker support (used for the PDF.js worker).
  worker: { format: 'iife' },
});


