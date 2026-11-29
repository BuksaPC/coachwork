import { describe, expect, it } from 'vitest';
import { FOCAL_MAX, FOCAL_MIN, captureSize, clampFocal, focalToFov, fovToFocal } from '../src/ui/viewport/photo';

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
});
