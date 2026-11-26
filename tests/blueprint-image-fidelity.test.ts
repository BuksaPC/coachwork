import { describe, expect, it } from 'vitest';
import { measureReferenceImage, squaredDistanceTransform, type ReferenceRaster } from '../src/body/blueprint-image-fidelity';
import type { ReferenceImage } from '../src/core/design';
import type { OverlaySeg } from '../src/body/blueprint-overlay';
import { newReference } from '../src/ui/reference/reference';
import { HELP_TEXT } from '../src/ui/help-text';

const ref = (): ReferenceImage => ({ ...newReference({ name: 'line art', dataUrl: '', view: 'side', width: 100, height: 100 }, 'a'), scale: 0.001, offset: [0, 0], measurementMask: { crop: [0, 0, 100, 100] } });
const raster = (): ReferenceRaster => ({ width: 100, height: 100, rgb: new Uint8Array(30000).fill(255) });
function ink(r: ReferenceRaster, x: number, y0 = 20, y1 = 80) { for (let y = y0; y <= y1; y++) r.rgb.fill(0, (y * 100 + x) * 3, (y * 100 + x) * 3 + 3); }
const line = (x: number, kind: OverlaySeg['kind'] = 'silhouette'): OverlaySeg => ({ kind, a: [(x - 50) * 0.001, 0.03], b: [(x - 50) * 0.001, -0.03] });

describe('independent image-based blueprint evidence', () => {
  it('exact EDT agrees with brute-force physical distances including anisotropic pixels', () => {
    const mask = new Uint8Array(7 * 9); mask[2 * 7 + 1] = mask[6 * 7 + 4] = 1;
    const dt = squaredDistanceTransform(mask, 7, 9, 0.002, 0.007);
    for (let y = 0; y < 9; y++) for (let x = 0; x < 7; x++) expect(dt[y * 7 + x]).toBeCloseTo(Math.min(
      ((x - 1) * 0.002) ** 2 + ((y - 2) * 0.007) ** 2, ((x - 4) * 0.002) ** 2 + ((y - 6) * 0.007) ** 2), 12);
    expect([...squaredDistanceTransform(new Uint8Array(9), 3, 3, 1, 1)].every((v) => v === Infinity)).toBe(true);
  });
  it('perfect image edges score zero without any blueprint trace input; a wrong build is measured in mm', () => {
    const image = raster(); ink(image, 40);
    const perfect = measureReferenceImage(ref(), image, [line(40)]).rows[0];
    expect(perfect.rms).toBe(0); expect(perfect.builtToImage.samples).toBe(61);
    const wrong = measureReferenceImage(ref(), image, [line(50)]).rows[0];
    expect(wrong.builtToImage.rms).toBeCloseTo(10); expect(wrong.imageToBuilt.rms).toBeCloseTo(10);
    expect(wrong.chamfer).toBeCloseTo(10);
  });
  it('reverse distance catches unbuilt edges which one-way fitting misses', () => {
    const image = raster(); ink(image, 40); ink(image, 70);
    const row = measureReferenceImage(ref(), image, [line(40)]).rows[0];
    expect(row.builtToImage.rms).toBe(0);
    expect(row.imageToBuilt.rms).toBeCloseTo(30 / Math.sqrt(2)); expect(row.chamfer).toBeCloseTo(7.5);
  });
  it('manual masks remove annotation pixels from BOTH directions; crop is inspectable', () => {
    const image = raster(); ink(image, 40); ink(image, 70);
    const r = ref(); r.measurementMask!.exclude = [[65, 0, 20, 100]];
    const report = measureReferenceImage(r, image, [line(40)]);
    expect(report.rows[0].rms).toBe(0); expect(report.removedPixels).toBe(61);
    expect(report.mask[50 * 100 + 70]).toBe(0); expect(report.mask[50 * 100 + 40]).toBe(2);
  });
  it('uses boundaries of solid black trim/tyres, not their filled interiors', () => {
    const image = raster();
    for (let x = 20; x <= 80; x++) ink(image, x);
    const report = measureReferenceImage(ref(), image, [line(20), line(80)]);
    expect(report.darkPixels).toBe(240);
    expect(report.mask[50 * 100 + 50]).toBe(1);
  });
  it('per-feature ownership is explicit and missing/empty/clipped evidence is never green', () => {
    const image = raster(); ink(image, 40); ink(image, 70);
    const report = measureReferenceImage(ref(), image, [line(40), line(70, 'glass')]);
    expect(report.rows.find((r) => r.feature === 'glass')?.rms).toBe(0);
    expect(report.rows.find((r) => r.feature === 'arch')?.status).toBe('missing-feature');
    expect(measureReferenceImage(ref(), raster(), [line(40)]).rows[0].status).toBe('no-image-edges');
    const clipped = line(-10); clipped.b = [0.01, 0];
    expect(measureReferenceImage(ref(), image, [clipped]).rows[0].status).toBe('clipped');
  });
  it('uses anisotropic scale and flips for millimetres, rejects mismatched raster metadata, supplies help', () => {
    const image = raster(); ink(image, 40);
    const r = { ...ref(), scaleX: 0.002, scaleY: 0.001, flipX: true };
    const built = line(50);
    expect(measureReferenceImage(r, image, [built]).rows[0].builtToImage.rms).toBeCloseTo(20);
    expect(() => measureReferenceImage({ ...r, width: 90 }, image, [])).toThrow();
    expect(HELP_TEXT['blueprint.imageFidelity'].what.length).toBeGreaterThan(30);
  });
});
