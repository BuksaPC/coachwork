import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  outputDir: 'out/test-results',
  use: {
    baseURL: 'http://127.0.0.1:5180',
    viewport: { width: 1440, height: 860 },
    acceptDownloads: true,
    launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: { command: 'vite --host 127.0.0.1 --config e2e/vite.config.ts --configLoader runner', url: 'http://127.0.0.1:5180', reuseExistingServer: true, timeout: 60_000 }
});
