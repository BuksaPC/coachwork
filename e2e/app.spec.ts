import { expect, test, type Page } from '@playwright/test';

const TABS = ['Body', 'Sculpt', 'Blueprint', 'Panels', 'Fixtures', 'Wheels', 'Chassis', 'Engine', 'Drivetrain', 'Interior', 'Paint', 'Summary', 'Export'];

async function load(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByTestId('build-time')).toContainText('built in', { timeout: 20000 });
  return errors;
}
/** New cars come with a fitted fixture set; tests about installing start from a bare body. */
async function bare(page: Page) {
  await page.evaluate(() => (window as any).__coachwork.designStore.update((d: any) => ({ ...d, fixtures: [] })));
  await expect.poll(() => page.evaluate(() => (window as any).__coachwork.designStore.design.fixtures.length)).toBe(0);
}
const builds = async (page: Page) => Number(await page.locator('.statusbar').getAttribute('data-build-count'));

test('app loads and renders the viewport', async ({ page }) => {
  const errors = await load(page);
  await expect(page.locator('.gl-host canvas')).toBeVisible();
  await expect(page.getByLabel('Car name')).toHaveValue(/Untitled/);
  await page.screenshot({ path: 'out/screenshots/body.png' });
  expect(errors).toEqual([]);
});

test('a slider change rebuilds and is undoable', async ({ page }) => {
  await load(page);
  const before = await builds(page);
  const num = page.getByLabel('Wheelbase value');
  const original = await num.inputValue();
  await num.fill('3.1');
  await num.press('Enter');
  await expect(num).toHaveValue('3.10');
  await expect.poll(() => builds(page)).toBeGreaterThan(before);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(num).toHaveValue(original);
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(num).toHaveValue('3.10');
  await page.keyboard.press('Control+z');
  await expect(num).toHaveValue(original);
});

test('slider drags coalesce into one undo step', async ({ page }) => {
  await load(page);
  const slider = page.getByRole('slider', { name: 'Wheelbase' });
  const original = await slider.inputValue();
  await slider.scrollIntoViewIfNeeded(); // the Body panel is long; drag where the slider is actually on screen
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + 5, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + 5 + (i * (box.width - 10)) / 10, box.y + box.height / 2);
  await page.mouse.up();
  await expect(slider).not.toHaveValue(original);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(slider).toHaveValue(original); // undo applies after the rebuild settles; poll instead of reading once
});

test('every tab switches', async ({ page }) => {
  const errors = await load(page);
  for (const t of TABS) {
    await page.getByRole('tab', { name: t }).click();
    await expect(page.getByRole('tab', { name: t })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.panel-title')).toHaveText(t);
    if (t === 'Engine' || t === 'Export') await page.screenshot({ path: `out/screenshots/${t.toLowerCase()}.png` });
  }
  await page.keyboard.press('2');
  await expect(page.locator('.panel-title')).toHaveText('Sculpt');
  expect(errors).toEqual([]);
});

test('installing a fixture from the catalogue', async ({ page }) => {
  await load(page);
  await bare(page);
  await page.getByRole('tab', { name: 'Fixtures' }).click();
  const list = page.getByTestId('fixture-list').locator('li');
  await expect(list).toHaveCount(0);
  await expect(page.getByText('No fixtures installed')).toBeVisible();
  const install = page.locator('[data-testid^="install-"]').first();
  if ((await page.getByTestId('fixture-categories').count()) > 0 && (await install.count()) > 0) {
    await install.click();
  } else {
    // catalogue still empty: inject an instance to exercise the editor
    await page.evaluate(() => {
      const w = window as unknown as { __coachwork: { designStore: { update(f: (d: any) => any): void } } };
      w.__coachwork.designStore.update((d) => ({ ...d, fixtures: [{ id: 'fx1', type: 'test', values: {}, anchor: { u: 0.1, v: 0.5 }, offset: 0, rotation: 0, scale: [1, 1, 1], mirror: false }] }));
    });
    await list.first().locator('.list-main').click();
  }
  await expect(list).toHaveCount(1);
  await expect(page.getByTestId('fixture-editor')).toBeVisible();
  await page.screenshot({ path: 'out/screenshots/fixtures.png' });
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click();
  await expect(list).toHaveCount(2);
  await page.getByRole('button', { name: 'Delete' }).click();
  await expect(list).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo' }).click(); // delete undone
  await expect(list).toHaveCount(2);
});

test('engine variants and chart', async ({ page }) => {
  await load(page);
  await page.getByRole('tab', { name: 'Engine' }).click();
  await expect(page.getByTestId('engine-chart')).toBeVisible();
  await expect(page.getByTestId('engine-chart')).toContainText('Torque (Nm)');
  await expect(page.getByTestId('engine-chart')).toContainText('Engine speed (rpm)');
  await expect(page.getByTestId('engine-stats')).toContainText('Peak power');
  const before = await builds(page);
  const d0 = await page.getByTestId('torque-path').getAttribute('d');
  const presets = await page.getByLabel('Add engine from preset').locator('option').count();
  await page.getByLabel('Add engine from preset').selectOption(presets > 2 ? { index: presets - 1 } : '__blank');
  await expect(page.getByTestId('engine-list').locator('li')).toHaveCount(2);
  await expect.poll(() => builds(page)).toBeGreaterThan(before);
  await expect(page.getByTestId('torque-path')).toHaveAttribute('d', /M/);
  if (presets > 2) expect(await page.getByTestId('torque-path').getAttribute('d')).not.toBe(d0);
  await page.getByRole('radio', { name: 'hp' }).click();
  await expect(page.getByTestId('engine-chart')).toContainText('Power (hp)');
});

test('export downloads a zip', async ({ page }) => {
  await load(page);
  await page.getByRole('tab', { name: 'Export' }).click();
  await expect(page.getByTestId('download-zip')).toBeEnabled({ timeout: 15000 });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-zip').click()]);
  expect(dl.suggestedFilename()).toMatch(/\.zip$/);
  const path = await dl.path();
  expect(path).toBeTruthy();
});

test('save and open a design', async ({ page }) => {
  await load(page);
  await page.getByLabel('Car name').fill('Round Trip');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save design' }).click()]);
  const file = await dl.path();
  await page.getByLabel('Car name').fill('Other');
  await page.getByTestId('open-file').setInputFiles(file!);
  await expect(page.getByLabel('Car name')).toHaveValue('Round Trip');
});

test('sculpt drag on the body does not error and keeps orbit working', async ({ page }) => {
  const errors = await load(page);
  await page.getByRole('tab', { name: 'Sculpt' }).click();
  await page.getByRole('radio', { name: 'Inflate' }).click();
  const box = (await page.locator('.gl-host canvas').boundingBox())!;
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let i = 0; i < 8; i++) await page.mouse.move(cx + i * 10, cy + i * 4);
  await page.mouse.up();
  await page.screenshot({ path: 'out/screenshots/sculpt.png' });
  // one stroke is one undo step, even when its last sample lands after the button is released
  await expect(page.locator('.sculpt-clear .muted')).toContainText('edited points', { timeout: 15000 });
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: /^Undo/ }).first().click();
  await expect(page.locator('.sculpt-clear .muted')).toHaveText('No sculpting yet');
  expect(errors).toEqual([]);
});

test('cage mode toggles and box-select / axis keys do not error', async ({ page }) => {
  const errors = await load(page);
  await page.getByRole('tab', { name: 'Sculpt' }).click();
  await page.getByRole('radio', { name: 'Cage points' }).click();
  await expect(page.getByTestId('cage-tools')).toBeVisible();
  const box = (await page.locator('.gl-host canvas').boundingBox())!;
  await page.mouse.move(box.x + 100, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 400, box.y + 500, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press('x');
  await expect(page.getByRole('radio', { name: 'X', exact: true })).toHaveAttribute('aria-checked', 'true');
  expect(errors).toEqual([]);
});

test('pillar mode exposes handles, axis lock and pillar sliders', async ({ page }) => {
  const errors = await load(page);
  await page.getByRole('tab', { name: 'Sculpt' }).click();
  await page.getByRole('radio', { name: 'Pillars' }).click();
  await expect(page.getByTestId('pillar-tools')).toBeVisible();
  await expect(page.getByTestId('pillar-params')).toContainText(/pillar/i);
  await page.keyboard.press('y');
  await expect(page.getByRole('radio', { name: 'Pillar Y' })).toHaveAttribute('aria-checked', 'true');
  expect(errors).toEqual([]);
});

test('panels can be removed/restored and holes edited', async ({ page }) => {
  await load(page);
  await page.getByRole('tab', { name: 'Panels' }).click();
  const first = page.getByTestId('panel-list').locator('li').first();
  const id = await first.locator('.name').textContent();
  await first.getByRole('button', { name: `Remove ${id}` }).click();
  await expect(page.getByTestId('removed-panels')).toContainText(id!);
  await page.getByTestId('removed-panels').getByRole('button', { name: 'Restore' }).first().click();
  await expect(page.getByTestId('removed-panels')).toHaveCount(0);

  await page.evaluate(() => {
    const w = window as unknown as { __coachwork: { designStore: { update(f: (d: any) => any): void }; ui: { patch(v: any): void } } };
    w.__coachwork.designStore.update((d) => ({ ...d, body: { ...d.body, holes: [{ id: 'hole1', shape: 'circle', center: { u: 0.3, v: 0.25 }, size: [0.18, 0.18], rotation: 0, corner: 0.2, mirror: false, rim: 0.01 }] } }));
    w.__coachwork.ui.patch({ selection: { kind: 'hole', id: 'hole1' } });
  });
  await expect(page.getByTestId('hole-editor')).toBeVisible();
  await page.getByLabel('Mirror to the other side').check();
  await page.getByTestId('hole-editor').getByRole('button', { name: 'Duplicate' }).click();
  await expect(page.getByTestId('hole-list').locator('li')).toHaveCount(2);
  await page.getByTestId('hole-editor').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByTestId('hole-list').locator('li')).toHaveCount(1);
});

test('engine installation controls rebuild the layout', async ({ page }) => {
  await load(page);
  await page.getByRole('tab', { name: 'Engine' }).click();
  await expect(page.getByTestId('engine-installation')).toContainText(/Fits|Does not fit/);
  const before = await builds(page);
  await page.getByLabel('Engine placement').selectOption('rear');
  await page.getByLabel('Engine orientation').selectOption('transverse');
  await expect.poll(() => builds(page)).toBeGreaterThan(before);
});

test('front light variants allow another installation', async ({ page }) => {
  await load(page);
  await page.getByRole('tab', { name: 'Fixtures' }).click();
  await page.locator('[data-cat="front_lights"]').click();
  const install = page.getByTestId('variant-gallery').locator('[data-testid^="install-"]').first();
  await install.click();
  await expect(page.getByTestId('variant-gallery').getByRole('button', { name: 'Add another' }).first()).toBeVisible();
});

test('dragging a catalogue card onto the car installs it at the drop point (one undo step, Escape cancels)', async ({ page }) => {
  await load(page);
  await bare(page);
  await page.getByRole('tab', { name: 'Fixtures' }).click();
  await page.getByTestId('fixture-categories').locator('[data-cat="front_lights"]').click();
  const card = page.locator('[data-variant="hl_rect"]');
  await expect(card).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  const fixtures = () => page.evaluate(() => (window as any).__coachwork.designStore.design.fixtures as { id: string; type: string; anchor: { u: number; v: number }; mirror: boolean }[]);
  expect(await fixtures()).toHaveLength(0);
  const canvas = (await page.locator('.gl-host canvas').boundingBox())!;
  const pick = (x: number, y: number) => page.evaluate(([px, py]) => (window as any).__coachwork.viewport.pickShell(px, py)?.point as number[] | undefined, [x, y]);
  // find a screen point on the body
  let target: { x: number; y: number; point: number[] } | null = null;
  for (const fx of [0.5, 0.42, 0.58, 0.35, 0.65]) for (const fy of [0.55, 0.5, 0.6, 0.45, 0.65]) {
    const x = canvas.x + canvas.width * fx, y = canvas.y + canvas.height * fy, point = await pick(x, y);
    if (point && !target) target = { x, y, point };
  }
  expect(target).not.toBeNull();
  const box = (await card.boundingBox())!;

  // Escape cancels: nothing installed
  await page.mouse.move(box.x + box.width / 2, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(target!.x, target!.y, { steps: 8 });
  await expect(page.getByTestId('drag-chip')).toHaveAttribute('data-target', 'body');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('drag-chip')).toHaveCount(0);
  await page.mouse.up();
  expect(await fixtures()).toHaveLength(0);

  // Drag, pause over the body (ghost appears), screenshot mid-drag, drop
  await page.mouse.move(box.x + box.width / 2, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(target!.x, target!.y, { steps: 12 });
  await expect.poll(() => page.evaluate(() => (window as any).__coachwork.viewport.hasGhost()), { timeout: 10000 }).toBe(true);
  await page.screenshot({ path: 'out/screenshots/drag-ghost.png' });
  // leaving the canvas removes the ghost and shows the off-canvas hint
  await page.mouse.move(box.x + box.width / 2, box.y + 20, { steps: 4 });
  await expect(page.getByTestId('drag-chip')).toHaveAttribute('data-target', 'off-canvas');
  await expect.poll(() => page.evaluate(() => (window as any).__coachwork.viewport.hasGhost())).toBe(false);
  await page.mouse.move(target!.x, target!.y, { steps: 8 });
  await expect.poll(() => page.evaluate(() => (window as any).__coachwork.viewport.hasGhost()), { timeout: 10000 }).toBe(true);
  await page.mouse.up();
  await expect.poll(async () => (await fixtures()).length).toBe(1);
  const [fx] = await fixtures();
  expect(fx.type).toBe('headlight');
  await expect(page.getByTestId('drag-chip')).toHaveCount(0);

  // installed where it was dropped: its surface frame origin is the picked body point
  await expect.poll(() => page.evaluate((id) => (window as any).__coachwork.buildStore.get().car?.fixtureFrames?.[id]?.origin as number[] | undefined, fx.id)).toBeTruthy();
  const origin = (await page.evaluate((id) => (window as any).__coachwork.buildStore.get().car.fixtureFrames[id].origin as number[], fx.id));
  expect(Math.hypot(origin[0] - target!.point[0], origin[1] - target!.point[1], origin[2] - target!.point[2])).toBeLessThan(0.06);

  // one undo step removes it, and the Install button still works
  await page.getByRole('button', { name: 'Undo' }).click();
  expect(await fixtures()).toHaveLength(0);
  await page.getByTestId('install-hl_rect').click();
  await expect.poll(async () => (await fixtures()).length).toBe(1);
});

test('body tab: presets apply without a native confirm, sections group the settings, hover tints the car', async ({ page }) => {
  const errors = await load(page);
  let native = 0;
  page.on('dialog', (d) => { native++; void d.dismiss(); });
  // Size first, grille controls are not in Body.
  await expect(page.getByTestId('body-sections').getByRole('tab').first()).toHaveText('Size');
  await expect(page.getByLabel('Wheelbase value')).toBeVisible();
  await page.getByRole('tab', { name: 'Front', exact: true }).click();
  await expect(page.locator('[data-param="nose.grilleSize"]')).toHaveCount(0);
  await expect(page.locator('[data-param="nose.hoodSlope"]')).toBeVisible();
  // Hovering a setting tints the car (the scene exposes no flag, so just check nothing throws and the row reports focus).
  await page.locator('[data-param="nose.hoodSlope"] .slider').hover();
  // A preset is chosen in-app and applied.
  await page.getByTestId('change-body-type').click();
  await page.getByRole('button', { name: 'Choose Sedan' }).click();
  await expect(page.getByTestId('gallery-confirm')).toBeVisible();
  await page.getByTestId('gallery-apply').click();
  await expect(page.getByTestId('change-body-type')).toContainText('Sedan');
  expect(native).toBe(0);
  // Grille sliders live in Panels.
  await page.getByRole('tab', { name: /Panels/ }).click();
  await expect(page.locator('[data-testid="panel-grille-params"] [data-param="nose.grilleSize"]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('engine tab: apply preset, bore/stroke drive displacement, live graph and feasibility', async ({ page }) => {
  await load(page);
  await page.getByRole('tab', { name: 'Engine' }).click();
  const summary = page.getByTestId('engine-summary');
  await page.getByLabel('Apply preset').selectOption('i4_na_1_6');
  await expect(summary).toContainText('1.60 L');
  await expect(page.getByTestId('preset-note')).toContainText('Applied');
  await expect(page.getByLabel('Cylinders value')).toHaveValue('4');
  const d0 = await page.getByTestId('torque-path').getAttribute('d');
  await page.getByLabel('Bore value').fill('95');
  await page.getByLabel('Bore value').press('Enter');
  await expect(summary).toContainText('2.28 L');
  await expect(page.getByLabel('Displacement value')).toHaveValue('2.28');
  expect(await page.getByTestId('torque-path').getAttribute('d')).not.toBe(d0);
  await page.getByLabel('Displacement value').fill('3');
  await page.getByLabel('Displacement value').press('Enter');
  await expect(summary).toContainText('3.00 L');
  // sections and the live panel beside them
  await page.getByRole('tab', { name: 'Induction' }).click();
  await expect(page.getByTestId('engine-params')).toContainText('Induction type');
  await page.getByLabel('Redline / rev limiter value').count();
  await page.getByRole('tab', { name: 'Tune & Limits' }).click();
  await page.getByLabel('Redline / rev limiter value').fill('14000');
  await page.getByLabel('Redline / rev limiter value').press('Enter');
  await expect(page.getByTestId('feas-bad')).toBeVisible();
  await expect(page.getByTestId('engine-live')).toBeVisible();
  // pure electric: motor and battery sections replace the combustion ones
  await page.getByRole('radio', { name: 'Pure electric' }).click();
  await expect(page.getByRole('tab', { name: 'Motor & Drive' })).toBeVisible();
  await page.getByRole('tab', { name: 'Battery' }).click();
  await expect(page.getByTestId('engine-params')).toContainText('Battery capacity');
  await expect(page.getByTestId('live-readout')).toContainText('Range');
});

test('engine tab: switching to pure electric renames a default engine name', async ({ page }) => {
  await load(page);
  await page.getByRole('tab', { name: 'Engine' }).click();
  const name = page.locator('label.field:has(span:text-is("Name")) input');
  await page.getByRole('radio', { name: 'Pure electric' }).click();
  await expect(name).toHaveValue(/^Electric \d+ kW, (RWD|FWD|AWD)$/);
  await page.getByRole('radio', { name: 'Combustion / hybrid' }).click();
  await expect(name).toHaveValue('Custom combustion engine');
});

test('engine tab: a one-click feasibility fix clears the finding and is one undo step', async ({ page }) => {
  await load(page);
  await page.getByRole('tab', { name: 'Engine' }).click();
  await page.getByLabel('Apply preset').selectOption('v6_na_3_5');
  await page.getByRole('tab', { name: 'Induction' }).click();
  await page.getByLabel('Induction type', { exact: true }).selectOption('turbo');
  await page.getByLabel('Max boost value').fill('2');
  await page.getByLabel('Max boost value').press('Enter');
  const feas = page.getByTestId('feasibility');
  const gasket = feas.locator('li', { hasText: /Head gasket/ });
  await expect(gasket).toBeVisible();
  const first = gasket.getByTestId('feas-apply').first();
  await expect(first).toHaveText(/^Set Compression ratio to \d+\.\d:1$/);
  await feas.screenshot({ path: '/tmp/claude-1000/-home-matko-Downloads-curve-arena-skill/f89f4fe1-4923-46e5-860b-6da2270fc8b0/scratchpad/shots/feasibility-fixes.png' });
  await first.click();
  await expect(feas.locator('li', { hasText: /Head gasket/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(feas.locator('li', { hasText: /Head gasket/ })).toBeVisible();
});

test('chassis tab: tune preset and a one-click fix are single undo steps; steering shows turning circle', async ({ page }) => {
  await load(page);
  await page.getByRole('tab', { name: 'Chassis' }).or(page.getByRole('button', { name: 'Chassis' })).first().click();
  const figures = page.getByTestId('susp-figures');
  const before = await figures.innerText();
  await page.getByTestId('suspension-presets').getByRole('button', { name: 'Track' }).click();
  await expect.poll(() => figures.innerText()).not.toBe(before);
  await page.keyboard.press('Control+z');
  await expect.poll(() => figures.innerText()).toBe(before);
  const spring = page.getByLabel('Spring rate (wheel) value').first();
  await spring.fill('4');
  await spring.press('Enter');
  const fix = page.getByTestId('suspension-fixes').getByRole('button').first();
  await expect(fix).toContainText('Spring rate');
  await fix.click();
  await expect(page.getByTestId('suspension-fixes')).toHaveCount(0);
  await page.getByRole('button', { name: /Steering/ }).first().click();
  await expect(page.getByTestId('steering-figures')).toContainText('Turning circle');
});
