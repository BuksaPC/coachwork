import preact from '@preact/preset-vite';
import { defineConfig } from 'vite';

export default defineConfig({
  root: new URL('../', import.meta.url).pathname,
  cacheDir: '/tmp/coachwork-vite-cache',
  plugins: [preact()],
  server: { port: 5180, strictPort: true }
});
