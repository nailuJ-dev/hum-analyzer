import { defineConfig } from 'vite';

// Static SPA, single page. Builds to ./dist (Vercel auto-detects Vite).
export default defineConfig({
  build: {
    target: 'es2020',
    sourcemap: false,
  },
  server: {
    host: true, // expose on LAN so you can test the mic from a phone (use https or localhost)
  },
});
