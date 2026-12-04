import { expect, test } from '@playwright/test';

// Every setting lives in exactly one place: no param control (id="p-<param>") may be offered by two tabs or two
// sub-sections of a tab. Opens every rail tab, every section/sub-tab strip, every collapsed group and "advanced" toggle.
test('every setting is offered in exactly one place', async ({ page }) => {
  test.setTimeout(300000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await expect(page.getByTestId('build-time')).toContainText('built in', { timeout: 60000 });
  const seen = new Map<string, Set<string>>();
  const grab = async (where: string) => {
    await page.evaluate(() => {
      document.querySelectorAll('#panel label').forEach((l) => { const cb = l.querySelector('input[type=checkbox]') as HTMLInputElement | null; if (cb && !cb.checked && /advanced/i.test(l.textContent ?? '')) cb.click(); });
      document.querySelectorAll('#panel details:not([open])').forEach((d) => d.setAttribute('open', ''));
    });
    await page.waitForTimeout(300);
    const ids = await page.evaluate(() => Array.from(document.querySelectorAll('#panel [id^="p-"]')).map((e) => e.id.slice(2)));
    for (const id of ids) { if (!seen.has(id)) seen.set(id, new Set()); seen.get(id)!.add(where); }
  };
  const tabs = page.locator('.rail [role=tab]');
  const n = await tabs.count();
  for (let i = 0; i < n; i++) {
    const tab = tabs.nth(i);
    const name = (await tab.getAttribute('id'))!.replace('tab-', '');
    await tab.click();
    await page.waitForTimeout(1500);
    const subs = page.locator('#panel .section-tabs button, #panel [role=tablist] [role=tab]');
    const labels = (await subs.allInnerTexts()).map((t) => t.trim().split('\n')[0]);
    if (!labels.length) { await grab(name); continue; }
    for (let j = 0; j < labels.length; j++) { await subs.nth(j).click(); await page.waitForTimeout(600); await grab(`${name}/${labels[j]}`); }
  }
  const twice = [...seen].filter(([, w]) => w.size > 1).map(([id, w]) => `${id}: ${[...w].join(' | ')}`);
  expect(seen.size).toBeGreaterThan(200);
  expect(twice).toEqual([]);
});
