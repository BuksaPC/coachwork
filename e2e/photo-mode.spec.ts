import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const OUT = process.env.PHOTO_OUT ?? 'out/photo-mode';

async function load(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByTestId('build-time')).toContainText('built in', { timeout: 20000 });
  return errors;
}

/** Reads width, height and colour type from a PNG's IHDR chunk. */
async function pngInfo(path: string) {
  const { readFileSync } = await import('node:fs');
  const b = readFileSync(path);
  expect(b.subarray(1, 4).toString('ascii')).toBe('PNG');
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), colorType: b[25] };
}

test('photo mode: presets, focal length, 2x save and Escape', async ({ page }) => {
  mkdirSync(OUT, { recursive: true });
  const errors = await load(page);
  const gl = page.locator('.gl-host');
  await page.getByRole('button', { name: 'Photo', exact: true }).click();
  const panel = page.getByTestId('photo-panel');
  await expect(panel).toBeVisible();
  const size = await gl.boundingBox();
  expect(size).not.toBeNull();
  await page.screenshot({ path: join(OUT, 'photo-mode-ui.png') });

  await panel.getByRole('button', { name: 'Side', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Side', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await panel.getByRole('button', { name: 'Low hero', exact: true }).click();
  await panel.getByRole('slider', { name: 'Focal length' }).fill('85');
  await panel.getByRole('combobox', { name: 'Background', exact: true }).selectOption('gradient');
  await panel.getByRole('combobox', { name: 'Lighting', exact: true }).selectOption('sunset');
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(OUT, 'photo-mode-low-sunset.png') });

  await panel.getByRole('button', { name: '2x', exact: true }).click();
  const [dl] = await Promise.all([page.waitForEvent('download'), panel.getByRole('button', { name: 'Save image' }).click()]);
  const file = join(OUT, '2x.png');
  await dl.saveAs(file);
  const info = await pngInfo(file);
  expect(info.width).toBe(Math.round(size!.width) * 2);
  expect(info.height).toBe(Math.round(size!.height) * 2);
  await expect(panel.locator('.photo-status')).toContainText('Saved');

  await panel.getByRole('checkbox', { name: 'Transparent background' }).check();
  await panel.getByRole('button', { name: '1x', exact: true }).click();
  const [dl2] = await Promise.all([page.waitForEvent('download'), panel.getByRole('button', { name: 'Save image' }).click()]);
  await dl2.saveAs(join(OUT, '1x-transparent.png'));
  expect((await pngInfo(join(OUT, '1x-transparent.png'))).colorType).toBe(6);

  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(page.getByRole('button', { name: 'Photo', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('photo mode: backdrop and framing matrix', async ({ page }) => {
  test.setTimeout(400_000);
  mkdirSync(OUT, { recursive: true });
  await load(page);
  await page.getByRole('button', { name: 'Photo', exact: true }).click();
  const panel = page.getByTestId('photo-panel');
  await expect(panel).toBeVisible();
  for (const bg of ['studio-dark', 'studio-light', 'gradient'] as const) {
    await panel.getByRole('combobox', { name: 'Background', exact: true }).selectOption(bg);
    for (const [view, label] of [['front34', 'Front 3/4'], ['low', 'Low hero'], ['top', 'Top']] as const) {
      await panel.getByRole('button', { name: label, exact: true }).click();
      await page.waitForTimeout(700);
      await page.screenshot({ path: join(OUT, `matrix-${bg}-${view}.png`) });
    }
  }
});
