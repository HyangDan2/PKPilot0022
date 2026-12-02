import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Static-only deployment: relative base so the bundle works from a GitHub Pages
// repository subpath (https://<user>.github.io/PKPilot0022/) without a server.
export default defineConfig({
  base: './',
  server: { host: '127.0.0.1', port: 5173, strictPort: false },
  preview: { host: '127.0.0.1', port: 4173 },
  plugins: [react()],
  build: {
    target: 'es2020',
    assetsInlineLimit: 0,
    sourcemap: false,
  },
  worker: {
    format: 'es',
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    reporters: ['default'],
  },
});
