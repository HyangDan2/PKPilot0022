/**
 * CP0 verification build — bundles the CAD worker + WASM exactly the way the
 * product would deploy them, but as an isolated QA harness (no app shell).
 *
 *   npx vite build --config scripts/cad-verify/vite.config.ts
 *
 * Output: dist-cad/ (served by scripts/cad-verify.py under /PKPilot0022/).
 */
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    assetsInlineLimit: 0,
    sourcemap: false,
    outDir: 'dist-cad',
    emptyOutDir: true,
    chunkSizeWarningLimit: 40_000,
    rollupOptions: {
      input: fileURLToPath(new URL('./index.html', import.meta.url)),
    },
  },
  worker: { format: 'es' },
});
