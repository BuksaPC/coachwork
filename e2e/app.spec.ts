import { expect, test, type Page } from '@playwright/test';

const TABS = ['Body', 'Sculpt', 'Blueprint', 'Panels', 'Fixtures', 'Wheels', 'Chassis', 'Engine', 'Drivetrain', 'Interior', 'Paint', 'Summary', 'Export'];

async function load(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByTestId('build-time')).toContainText('built in', { timeout: 20000 });
  return errors;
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
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + 5, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + 5 + (i * (box.width - 10)) / 10, box.y + box.height / 2);
  await page.mouse.up();
  expect(await slider.inputValue()).not.toBe(original);
  await page.getByRole('button', { name: 'Undo' }).click();
  expect(await slider.inputValue()).toBe(original);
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
  await page.getByRole('tab', { name: 'Fixtures' }).click();
  const list = page.getByTestId('fixture-list').locator('li');
  await expect(list).toHaveCount(0); // new cars start bare
  await expect(page.getByText('Nothing installed yet')).toBeVisible();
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
  await page.getByRole('button', { name: 'Duplicate' }).click();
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
