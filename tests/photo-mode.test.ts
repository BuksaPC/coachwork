import { describe, expect, it } from 'vitest';
import { FOCAL_MAX, FOCAL_MIN, captureSize, clampFocal, fitDistance, focalToFov, fovToFocal } from '../src/ui/viewport/photo';

describe('photo mode helpers', () => {
  it('maps full-frame focal length to vertical field of view', () => {
    expect(focalToFov(24)).toBeCloseTo(53.13, 1);
    expect(focalToFov(50)).toBeCloseTo(27.0, 1);
    // The orbit camera (32 degrees) is about 42 mm, so the photo default matches it.
    expect(fovToFocal(32)).toBeCloseTo(41.85, 1);
  });

  it('round-trips focal length through field of view', () => {
    for (const mm of [FOCAL_MIN, 35, 40, 50, 85, FOCAL_MAX]) expect(fovToFocal(focalToFov(mm))).toBeCloseTo(mm, 6);
  });

  it('clamps focal length to the slider range', () => {
    expect(clampFocal(5)).toBe(FOCAL_MIN);
    expect(clampFocal(200)).toBe(FOCAL_MAX);
    expect(focalToFov(1)).toBeCloseTo(focalToFov(FOCAL_MIN), 9);
    expect(focalToFov(FOCAL_MAX)).toBeLessThan(focalToFov(FOCAL_MIN));
  });

  it('sizes captures as a multiple of the viewport', () => {
    expect(captureSize(1440, 860, 2, 8192)).toEqual({ width: 2880, height: 1720, scale: 2 });
    expect(captureSize(1441.4, 859.6, 1, 8192)).toEqual({ width: 1441, height: 860, scale: 1 });
    expect(captureSize(1440, 860, 4, 8192)).toMatchObject({ width: 5760, height: 3440, scale: 4 });
  });

  it('shrinks captures that would exceed the GPU limit', () => {
    const c = captureSize(1440, 860, 4, 4096);
    expect(c.width).toBe(4096);
    expect(c.scale).toBeCloseTo(4096 / 1440, 9);
    expect(c.height).toBe(Math.round(860 * c.scale));
  });

  it('fits a bounding sphere in the frame for any focal length and aspect', () => {
    const r = 2.8;
    for (const mm of [FOCAL_MIN, 42, FOCAL_MAX]) {
      for (const aspect of [0.5, 1.67, 2.2]) {
        const v = focalToFov(mm), d = fitDistance(r, v, aspect);
        const halfV = Math.atan(r / d), halfH = Math.atan(Math.tan((v * Math.PI) / 360) * aspect);
        expect(halfV).toBeLessThanOrEqual((v * Math.PI) / 360 + 1e-9);
        expect(Math.atan(r / d)).toBeLessThanOrEqual(Math.min((v * Math.PI) / 360, Math.atan(Math.tan((v * Math.PI) / 360) * aspect)) + 1e-9);
        expect(halfH).toBeGreaterThan(0);
      }
    }
    // Longer lenses stand further back for the same subject.
    expect(fitDistance(r, focalToFov(85), 1.67)).toBeGreaterThan(fitDistance(r, focalToFov(24), 1.67));
  });
});
