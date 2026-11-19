import { chromium } from '@playwright/test';
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errors: string[] = [];
p.on('pageerror', (e) => errors.push(String(e)));
await p.goto('http://127.0.0.1:5180/');
await p.waitForTimeout(4000);
await p.getByRole('tab', { name: 'Fixtures' }).click();
await p.waitForTimeout(1500);
await p.screenshot({ path: 'out/shot-fixtures.png' });
const names = ['Front lights', 'Rear lights', 'Grilles', 'Front lips & splitters', 'Spoilers & wings', 'Diffusers', 'Side skirts', 'Mirrors', 'Exhausts', 'Fenders', 'Plates & badges'];
let n = 0;
for (const name of names) {
  await p.getByRole('button', { name: new RegExp('^' + name.replace(/[&]/g, '.')) }).first().click().catch(() => {});
  await p.waitForTimeout(300);
  const btns = p.getByRole('button', { name: /^Install$/ });
  const k = await btns.count();
  if (k) { await btns.nth(Math.min(k - 1, 2)).click(); n++; await p.waitForTimeout(900); }
}
await p.waitForTimeout(2000);
await p.screenshot({ path: 'out/shot-installed.png' });
await p.getByRole('button', { name: 'Rear', exact: true }).click().catch(() => {});
await p.waitForTimeout(1500);
await p.screenshot({ path: 'out/shot-installed-rear.png' });
console.log('installed', n, 'errors', errors);
await b.close();
