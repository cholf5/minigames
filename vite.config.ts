import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { pwaPlugin } from './src/pwa/buildPlugin';

// GitHub Pages serves project sites from /<repository-name>/.
// Set BASE_PATH in CI (derived from the repository name); local dev can leave it unset.
const basePath = process.env.BASE_PATH ?? '/mini-games/';

export default defineConfig({
  base: basePath,
  plugins: [react(), tailwindcss(), pwaPlugin()],
  server: {
    host: true,
    port: 5173,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    // Phaser is a large dependency but it is only loaded in the lazily-imported Snake chunk.
    chunkSizeWarningLimit: 1400,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'scripts/**/*.test.mjs'],
    restoreMocks: true,
    // Several game tasks and their test runners share the machine; give slow cases headroom
    // instead of failing them on transient CPU contention.
    testTimeout: 15000,
    hookTimeout: 15000,
  },
});
