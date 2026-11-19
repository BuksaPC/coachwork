/**
 * Renders PNGs of engine presets with Playwright chromium + three.js into out/snapshots/.
 * Usage: npx vite-node scripts/snapshot-engine.ts [presetId[:view] ...]   (views: front34 rear34 top side front)
 */
import { createServer } from 'vite';
import { chromium } from '@playwright/test';

const args: string[] = (globalThis as unknown as { process: { argv: string[] } }).process.argv.slice(2);
const jobs = (args.length ? args : ['i4_turbo_2_0', 'v8_cross_5_0', 'w16_quad_8_0', 'rotary_1_3']).map((a) => {
  const parts = a.split(':');
  return { preset: parts[0], view: parts[1] || 'front34', v: parts.slice(2).join(':') };
});
const server = await createServer({ configFile: false, root: 'scripts/snapshot', server: { port: 5199, strictPort: false, fs: { allow: ['.'] } }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls?.local[0] ?? 'http://localhost:5199/';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
page.on('pageerror', (e) => console.error('page error', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.error('console', m.text()); });
for (const j of jobs) {
  await page.goto(`${base}?preset=${j.preset}&view=${j.view}${j.v ? `&v=${encodeURIComponent(j.v)}` : ''}`);
  await page.waitForFunction('window.__done === true', undefined, { timeout: 30000 });
  const file = `out/snapshots/${j.preset}_${j.view}${j.v ? '_custom' : ''}.png`;
  await page.screenshot({ path: file });
  console.log('wrote', file, JSON.stringify(await page.evaluate('window.__info')));
}
await browser.close();
await server.close();
