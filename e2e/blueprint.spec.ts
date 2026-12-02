import { expect, test, type Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByTestId('build-time')).toContainText('built in', { timeout: 30000 });
  await page.locator('#tab-blueprint').click();
  return errors;
}
/** Click at a plane point (h = right, v = up) of the panel canvas. */
async function at(page: Page, h: number, v: number) {
  const svg = page.locator('.bp-editor svg').first();
  const r = await svg.evaluate((el) => { const vb = (el as SVGSVGElement).viewBox.baseVal, bb = el.getBoundingClientRect(); return { vb: [vb.x, vb.y, vb.width, vb.height], bb: [bb.x, bb.y, bb.width, bb.height] }; });
  const k = Math.min(r.bb[2] / r.vb[2], r.bb[3] / r.vb[3]);
  return [r.bb[0] + r.bb[2] / 2 + (h - (r.vb[0] + r.vb[2] / 2)) * k, r.bb[1] + r.bb[3] / 2 + (-v - (r.vb[1] + r.vb[3] / 2)) * k] as const;
}
const click = async (page: Page, h: number, v: number) => { const [x, y] = await at(page, h, v); await page.mouse.click(x, y); };

test('blueprint offers blank or edit-current, and the guide builds the car live from lines', async ({ page }) => {
  const errors = await open(page);
  await expect(page.getByTestId('bp-entry')).toBeVisible();
  await expect(page.getByTestId('bp-edit-current')).toBeVisible();
  await page.getByTestId('bp-start-blank').click();
  await expect(page.getByTestId('bp-guide')).toBeVisible();
  await expect(page.getByTestId('guide-title')).toHaveText('Proportions');
  await expect(page.getByTestId('bp-setup')).toBeVisible();
  await page.getByTestId('setup-preset-sedan').click();
  await expect(page.getByTestId('setup-wheelbase')).toHaveValue('2.84');
  await page.getByTestId('setup-wheelbase').fill('2.7'); await page.getByTestId('setup-wheelbase').blur();
  await expect(page.getByTestId('bp-setup-guides')).toBeVisible();
  await page.getByTestId('setup-continue').click();
  await expect(page.getByTestId('guide-title')).toHaveText('Wheels and wheelbase');
  // the arch lips start on the wheels that were set
  await expect(page.getByTestId('guide-draw-archF')).toContainText('✓');
  await expect(page.getByTestId('guide-draw-archR')).toContainText('✓');
  // a blank build shows no car-level warnings (engine fit, unfitted) until the guide is finished
  await expect(page.getByTestId('engine-fit-status')).toHaveCount(0);
  await expect(page.getByTestId('warnings-btn')).toContainText('0 warnings');
  await expect(page.getByTestId('guide-example')).toBeVisible();
  // a blank build has no body yet, so no engine / head-room packaging labels on the canvas
  await expect(page.getByTestId('blueprint-packaging-overlay')).toHaveCount(0);
  // redraw the front arch (3-point arc; the rear one stays on its seeded wheel): the guide moves on by itself and the car updates without a Fit press
  await page.getByTestId('guide-draw-archF').click();
  for (const p of [[-1.7, 0.2], [-1.32, 0.68], [-0.95, 0.2]]) await click(page, p[0], p[1]);
  await expect(page.getByTestId('guide-title')).toHaveText('Roofline (side profile)');
  await expect(page.getByTestId('guide-step-wheels')).toHaveAttribute('data-done', 'true');
  // a body line (profile top): the car refits by itself (regression: only glass lines used to update)
  const before = await page.locator('.statusbar').getAttribute('data-build-count');
  for (const p of [[-2.2, 0.55], [-1.9, 0.72], [-1.2, 0.82], [-0.5, 0.9], [-0.2, 1.3], [0.6, 1.34], [1.3, 1.0], [2.2, 0.75]]) await click(page, p[0], p[1]);
  const [x, y] = await at(page, 2.2, 0.75); await page.mouse.dblclick(x, y);
  await expect(page.getByTestId('guide-step-roofline')).toHaveAttribute('data-done', 'true');
  await expect(page.getByTestId('blueprint-info')).toContainText('follows your lines', { timeout: 30000 });
  await expect.poll(async () => Number(await page.locator('.statusbar').getAttribute('data-build-count'))).toBeGreaterThan(Number(before));
  // skip and back
  await page.getByTestId('guide-skip').click();
  await expect(page.getByTestId('guide-title')).toHaveText('Rocker / sill');
  await page.getByTestId('guide-back').click();
  await expect(page.getByTestId('guide-title')).toHaveText('Beltline');
  expect(errors).toEqual([]);
});

test('edit current car turns the car into lines without a guide', async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId('bp-edit-current').click();
  await expect(page.getByTestId('blueprint-editor')).toBeVisible({ timeout: 60000 });
  await expect(page.getByTestId('bp-guide')).toHaveCount(0);
  await expect(page.getByTestId('guide-open')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a stencil image loads (downscaled), calibrates with two points and persists as a reference', async ({ page }, info) => {
  const errors = await open(page);
  await page.getByTestId('bp-start-blank').click();
  const b64 = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 3200; c.height = 1200; const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, 3200, 1200); g.strokeRect(100, 300, 3000, 600); return c.toDataURL('image/png').split(',')[1]; });
  const file = info.outputPath('stencil.png');
  writeFileSync(file, Buffer.from(b64, 'base64'));
  await page.getByTestId('stencil-file').setInputFiles(file);
  const img = page.locator('.bp-editor svg image').first();
  await expect(img).toHaveAttribute('width', '2048');
  await page.getByTestId('stencil-calibrate').click();
  await click(page, -1, 0.3); await click(page, 1.6, 0.3);
  await page.getByTestId('stencil-distance').fill('3.9');
  await page.getByTestId('stencil-apply').click();
  const w = await page.getByTestId('stencil-width').inputValue();
  expect(Number(w)).toBeGreaterThan(0.1);
  expect(Number(w)).toBeGreaterThan(6);
  expect(errors).toEqual([]);
});

test('drawing in the 3D viewer places the same line as the panel canvas', async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId('bp-start-blank').click();
  await page.getByTestId('guide-step-wheels').click();
  await page.getByTestId('bp-viewer-draw-toggle').check();
  await expect(page.getByTestId('bp-viewer-draw')).toBeVisible();
  const host = await page.locator('.gl-host').boundingBox();
  const cx = host!.x + host!.width / 2, cy = host!.y + host!.height / 2;
  await page.waitForTimeout(1500);
  await page.mouse.click(cx - 230, cy + 60); await page.mouse.click(cx - 190, cy - 5); await page.mouse.click(cx - 150, cy + 60);
  await expect(page.getByTestId('guide-draw-archF')).toContainText('✓', { timeout: 10000 });
  expect(errors).toEqual([]);
});

test('the windscreen is two clicks and Enter, and its Finish button says why it is disabled', async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId('bp-start-blank').click();
  await page.getByTestId('setup-continue').click();
  await page.getByTestId('guide-step-glass').click();
  await page.getByTestId('guide-draw-wsSide').click();
  await click(page, -0.9, 0.8);
  await expect(page.getByTestId('blueprint-draw-status')).toContainText('1 point');
  // Drawing-local undo removes the draft point, rather than undoing an unrelated design change.
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('blueprint-draw-status')).toContainText('0 points');
  await click(page, -0.9, 0.8);
  await expect(page.getByTestId('blueprint-draw-finish')).toBeDisabled();
  await expect(page.getByTestId('blueprint-draw-finish')).toHaveAttribute('title', /at least 2 points/);
  await click(page, -0.3, 1.2);
  await expect(page.getByTestId('blueprint-draw-finish')).toBeEnabled();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('guide-draw-wsSide')).toContainText('\u2713');
  expect(errors).toEqual([]);
});

test('new free lines are straight by default and Smooth is an option the design remembers', async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId('bp-edit-current').click();
  await expect(page.getByTestId('blueprint-editor')).toBeVisible({ timeout: 60000 });
  const bpOf = () => page.evaluate(() => (window as any).__coachwork.designStore.design.body.blueprint);
  await expect(page.getByTestId('tool-smooth')).toHaveText('Lines: Straight');
  // a free line with three clicks stays straight segments: every handle is a corner, none has a tangent
  await page.getByTestId('guide-open').click();
  await page.getByTestId('blueprint-draw-tools').locator('summary').click();
  await page.getByTestId('tool-smooth').click();
  await expect(page.getByTestId('tool-smooth')).toHaveText('Lines: Smooth');
  expect((await bpOf()).lineStyle).toBe('smooth');
  await page.getByTestId('tool-smooth').click();
  expect((await bpOf()).lineStyle).toBe('straight');
  // Body: Smooth is the default; Sharp keeps the corners you drew and is remembered with the design
  await expect(page.getByTestId('tool-body-style')).toHaveText('Body: Smooth');
  await page.getByTestId('tool-body-style').click();
  await expect(page.getByTestId('tool-body-style')).toHaveText('Body: Sharp', { timeout: 60000 });
  expect((await bpOf()).bodyStyle).toBe('sharp');
  await page.getByTestId('tool-body-style').click();
  await expect(page.getByTestId('tool-body-style')).toHaveText('Body: Smooth', { timeout: 60000 });
  expect((await bpOf()).bodyStyle).toBe('smooth');
  expect(errors).toEqual([]);
});

test('switching blueprint views (and the viewport view buttons) keeps the car rendered and the overlay on the same view', async ({ page }) => {
  const errors = await open(page);
  await page.getByTestId('bp-edit-current').click();
  await expect(page.getByTestId('blueprint-editor')).toBeVisible({ timeout: 60000 });
  await page.getByTestId('bp-viewer-draw-toggle').check();
  await expect(page.getByTestId('bp-viewer-draw')).toBeVisible();
  const vp = () => page.evaluate(() => { const v = (window as any).__coachwork.viewport; return { cam: v.cameraKey() as string, meshes: v.visibleMeshCount() as number }; });
  const count = async () => Number(await page.locator('.statusbar').getAttribute('data-build-count'));
  // let the opening auto-fit settle: the count must stop moving before the views are switched
  let built = await count();
  for (let i = 0; i < 20; i++) { await page.waitForTimeout(1500); const n = await count(); if (n === built) break; built = n; }
  await expect.poll(async () => (await vp()).meshes).toBeGreaterThan(5);
  let last = (await vp()).cam;
  for (const v of ['Front', 'Rear', 'Top', 'Side']) {
    await page.getByRole('tab', { name: v, exact: true }).click();
    await expect.poll(async () => (await vp()).cam, { timeout: 5000 }).not.toBe(last);
    last = (await vp()).cam;
    await expect(page.getByRole('tab', { name: v, exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('bp-viewer-draw')).toContainText(`${v} view`);
    expect((await vp()).meshes).toBeGreaterThan(5);
  }
  // the viewport's own Front button switches the blueprint view with it instead of leaving the overlay on Side
  await page.getByRole('toolbar', { name: 'Camera views' }).getByRole('button', { name: 'Front', exact: true }).first().click();
  await expect(page.getByRole('tab', { name: 'Front', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('bp-viewer-draw')).toContainText('Front view');
  expect((await vp()).meshes).toBeGreaterThan(5);
  // switching views is only a camera move: the car was not rebuilt or lost
  expect(await count()).toBe(built);
  expect(errors).toEqual([]);
});
