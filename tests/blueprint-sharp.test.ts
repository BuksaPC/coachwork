/**
 * Body: Sharp. A boxy three-box car drawn only with straight segments builds with crisp creases at the drawn corners and flat
 * panels between them, still without a defect; the default Smooth body is untouched (the other blueprint tests cover it).
 */
import { describe, expect, it } from 'vitest';
import type { CarDesign } from '../src/core/design';
import { normalizeBlueprint } from '../src/body/blueprint';
import { cornerHandles } from '../src/body/blueprint-sharp';
import { buildShape } from '../src/body/build';
import { bodyStyleOf, curveSig, fitDesign, lineStyleOf, setBodyStyle } from '../src/ui/state/blueprint-ops';
import { blueprintDefects, blueprintRipples } from '../src/body/blueprint-defects';
import { boxyDesign } from './helpers/boxy-car';

/** Centre line of the roof / bonnet / boot (top row): position, height and surface normal at every grid station. */
function profile(d: CarDesign) {
  const g = buildShape(d, 2).grid, f = (g.U - 1) / 41, j = 13 * f;
  const P = (i: number) => { const q = (i * g.V + j) * 3; return { y: g.pos[q + 1], z: g.pos[q + 2], n: [g.nrm[q], g.nrm[q + 1], g.nrm[q + 2]] }; };
  const ang = (a: number[], b: number[]) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180 / Math.PI;
  const at = (y: number) => { let b = 0; for (let i = 0; i < g.U - 1; i++) if (Math.abs(P(i).y - y) < Math.abs(P(b).y - y)) b = i; return b; };
  return {
    /** Normal change across a corner (over +-12 cm) and the largest change between two neighbouring grid points there. */
    corner(y: number) {
      const i0 = at(y - 0.12), i1 = at(y + 0.12); let step = 0;
      for (let i = i0; i < i1; i++) step = Math.max(step, ang(P(i).n, P(i + 1).n));
      return { across: ang(P(i0).n, P(i1).n), step };
    },
    /** Largest distance (m) from the straight line between the ends of a panel, and the spread of its normal (degrees). */
    panel(y0: number, y1: number) {
      const i0 = at(y0), i1 = at(y1); let dev = 0, spread = 0;
      for (let i = i0; i <= i1; i++) {
        const t = (P(i).y - P(i0).y) / (P(i1).y - P(i0).y);
        dev = Math.max(dev, Math.abs(P(i).z - (P(i0).z + t * (P(i1).z - P(i0).z)))); spread = Math.max(spread, ang(P(i0).n, P(i).n));
      }
      return { dev, spread };
    }
  };
}
/** Spread (m) of one world coordinate over a block of the surface: stations s0..s1, rows k0..k1 (axis 0 = x flank, 1 = y end face). */
function spread(d: CarDesign, s0: number, s1: number, k0: number, k1: number, axis: 0 | 1) {
  const g = buildShape(d, 2).grid, f = (g.U - 1) / 41;
  let lo = Infinity, hi = -Infinity;
  for (let i = Math.ceil(s0 * f); i <= s1 * f; i++) for (let j = Math.ceil(k0 * f); j <= k1 * f; j++) { const v = g.pos[(i * g.V + j) * 3 + axis]; lo = Math.min(lo, v); hi = Math.max(hi, v); }
  return hi - lo;
}
const CORNERS = [-0.95, -0.6, 0.95, 1.3]; // windscreen base, roof front, roof rear, boot (the drawn 45 degree turns of the profile line)
const PANELS: [number, number][] = [[-2.2, -1.05], [-0.5, 0.85], [1.4, 2.2]]; // bonnet, roof, boot lid

describe('Body: Sharp', () => {
  it('is off by default and persisted when chosen', () => {
    const d = boxyDesign('smooth');
    expect(bodyStyleOf(d.body.blueprint)).toBe('smooth');
    const sharp = boxyDesign('sharp').body.blueprint!;
    expect(bodyStyleOf(normalizeBlueprint(JSON.parse(JSON.stringify(sharp))))).toBe('sharp');
    expect(normalizeBlueprint(JSON.parse(JSON.stringify({ ...sharp, bodyStyle: 'wobbly' })))!.bodyStyle).toBeUndefined();
    expect(lineStyleOf(normalizeBlueprint(JSON.parse(JSON.stringify({ ...sharp, lineStyle: 'smooth' }))))).toBe('smooth');
    // a smooth design keeps its old signature (stored fits stay valid); switching style makes the fit stale
    expect(curveSig(d.body.blueprint!)).toBe(JSON.stringify([true, d.body.blueprint!.curves.map((c) => [c.id, c.row, c.station, true, c.points])]));
    expect(curveSig(sharp)).not.toBe(curveSig({ ...sharp, bodyStyle: undefined }));
  });

  it('puts the user\'s own slider values back when the body goes back to Smooth', () => {
    const d0 = boxyDesign('smooth');
    const mine = { ...d0, body: { ...d0.body, values: { ...d0.body.values, 'nose.hoodCamber': 0.11, 'nose.chin': 42 } } };
    const sharp = setBodyStyle(mine, 'sharp');
    expect(sharp.body.values['nose.hoodCamber']).toBe(0); // the sharp body is flat
    expect(sharp.body.blueprint!.sharpSaved).toMatchObject({ 'nose.hoodCamber': 0.11, 'nose.chin': 42 });
    const refit = setBodyStyle({ ...sharp }, 'sharp'); // a second sharp fit keeps the first values
    expect(refit.body.blueprint!.sharpSaved).toMatchObject({ 'nose.hoodCamber': 0.11 });
    const back = setBodyStyle(sharp, 'smooth');
    expect(back.body.values['nose.hoodCamber']).toBe(0.11);
    expect(back.body.values['nose.chin']).toBe(42);
    expect(back.body.blueprint!.sharpSaved).toBeUndefined();
    expect(bodyStyleOf(back.body.blueprint)).toBe('smooth');
  });

  it('finds the corners of a drawn line, not its collinear points', () => {
    const c = { id: 'top', view: 'side' as const, points: [[0, 0], [1, 0], [2, 0], [2.5, 0.5], [3, 1]].map(([h, v]) => ({ h, v, corner: true })) };
    expect(cornerHandles(c)).toEqual([2]);
    expect(cornerHandles({ ...c, points: c.points.map((p) => ({ h: p.h, v: p.v })) })).toEqual([]);
  });

  describe('a boxy car drawn with straight lines', () => {
    const sharp = fitDesign(boxyDesign('sharp')).design, smooth = fitDesign(boxyDesign('smooth')).design;
    const ps = profile(sharp), pm = profile(smooth);

    it('has crisp creases at the drawn corners (much sharper than the smooth body)', () => {
      for (const y of CORNERS) {
        const a = ps.corner(y), b = pm.corner(y);
        expect(a.across, `across corner ${y}`).toBeGreaterThan(40); // the line turns by 45 - 48 degrees
        expect(a.step, `crease step ${y}`).toBeGreaterThan(20); // all of it within a grid cell or two
        expect(a.step, `smooth step ${y}`).toBeGreaterThan(b.step);
        expect(a.across, `smooth across ${y}`).toBeGreaterThan(b.across + 5);
      }
    });

    it('has flat panels between the corners (bonnet, roof, boot)', () => {
      for (const [y0, y1] of PANELS) {
        const p = ps.panel(y0, y1);
        expect(p.dev, `deviation from straight ${y0}..${y1}`).toBeLessThan(0.004);
        expect(p.spread, `normal spread ${y0}..${y1}`).toBeLessThan(3);
        expect(p.dev).toBeLessThan(pm.panel(y0, y1).dev / 4);
      }
    });

    it('has a flat nose face, flat flanks and a flat rear quarter (no crumpled corners, waves or bulges)', () => {
      const regions: [string, number, number, number, number, 0 | 1, number][] = [
        // [name, s0, s1, k0, k1, axis, limit (m)]: the nose face is one plane; the flank above the arches stays at one width
        ['nose face', 1, 2, 3, 12, 1, 0.012],
        ['front flank (ahead of and over the arch)', 4, 12, 7, 8, 0, 0.035],
        ['rear quarter (over the arch to the tail)', 30, 37, 7, 8, 0, 0.02],
        ['cabin flank', 17, 26, 7, 8, 0, 0.025]
      ];
      for (const [name, s0, s1, k0, k1, axis, limit] of regions) {
        const a = spread(sharp, s0, s1, k0, k1, axis);
        expect(a, `${name}`).toBeLessThan(limit);
        expect(a, `${name} vs smooth`).toBeLessThan(spread(smooth, s0, s1, k0, k1, axis));
      }
    });

    it('has no defect and no ripple', () => {
      expect(blueprintDefects(sharp).defects.filter((d) => d.kind !== 'ripple')).toEqual([]);
      expect(blueprintRipples(sharp)).toHaveLength(0);
      expect(blueprintDefects(sharp).defects).toHaveLength(0);
    });

    it('keeps the drawn lines exactly as drawn, and the smooth body is the one from before', () => {
      const drawn = boxyDesign('sharp').body.blueprint!.curves;
      for (const c of sharp.body.blueprint!.curves.filter((x) => drawn.some((d) => d.id === x.id))) expect(c.points, c.id).toEqual(drawn.find((d) => d.id === c.id)!.points);
      expect(bodyStyleOf(smooth.body.blueprint)).toBe('smooth');
    });
  });
}, 900000);
