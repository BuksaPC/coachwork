import { FAST_TEST_FILES } from './scripts/test-suites';
import preact from '@preact/preset-vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [preact()],
  server: { port: 5180, strictPort: true },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        // Keep the large, slow-changing runtimes out of the application chunk.  This makes
        // repeat loads cache-friendly and, together with the lazy panel imports, keeps the
        // initial module graph small enough to parse without a multi-megabyte long task.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('/three-mesh-bvh/')) return 'three-bvh';
          if (id.includes('/three/')) return 'three';
          if (id.includes('/jszip/') || id.includes('/pako/') || id.includes('/fflate/')) return 'archive';
          if (id.includes('/preact/')) return 'preact';
          return 'vendor';
        }
      }
    }
  },
  test: {
    environment: 'node', testTimeout: 30000,
    projects: [
      { extends: true, test: { name: 'fast', include: FAST_TEST_FILES, sequence: { groupOrder: 2 } } },
      { extends: true, test: { name: 'slow', include: ['tests/**/*.test.ts'],
        exclude: [...FAST_TEST_FILES, 'tests/engine.test.ts', 'tests/material-textures.test.ts'], sequence: { groupOrder: 2 } } },
      // These files assert wall-clock budgets. Run them alone, before the CPU-heavy fit/physics pool.
      { extends: true, test: { name: 'slow-engine-timing', include: ['tests/engine.test.ts'], sequence: { groupOrder: 0 } } },
      { extends: true, test: { name: 'slow-texture-timing', include: ['tests/material-textures.test.ts'], sequence: { groupOrder: 1 } } }
    ]
  }
});
