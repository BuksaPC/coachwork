import { describe, expect, it } from 'vitest';
import { createDefaultDesign } from '../src/core/pipeline';
import { assertValidMesh, meshBounds } from '../src/core/mesh';
import type { FixtureInstance, Values } from '../src/core/design';
import { mockSurface } from '../src/core/mock-surface';
import { buildBody } from '../src/body';
import {
  GRILLE_PATTERNS, GRILLE_SHAPES, GRILLE_TRIANGLE_BUDGET, grille, side_intake,
  grilleOutline, parseGrillePoints, resolveGrilleConform, resolveGrillePlacement
} from '../src/parts/grille';
import { buildFixtures, fixtureFrame } from '../src/parts/fixtures';

const instance = (values: FixtureInstance['values']): FixtureInstance => ({
  id: 'designer', type: 'grille', anchor: { u: 0.5, v: 0.3 }, values,
  offset: 0, rotation: 0, scale: [1, 1, 1], mirror: false
});

describe('grille designer', () => {
  for (const [shape] of GRILLE_SHAPES) for (const [style] of GRILLE_PATTERNS) {
    it(`${shape} × ${style} is valid and bounded at normal and maximum density`, () => {
      for (const values of [{ shape, style }, { shape, style, count: 40, width: 2.8, height: 1.2, angle: 37, thickness: 0.06 }] as Values[]) {
        const meshes = grille.build(values, [1, 1, 1]);
        expect(meshes.length).toBeGreaterThan(0);
        expect(meshes.length).toBeLessThanOrEqual(3);
        for (const mesh of meshes) assertValidMesh(mesh);
        expect(meshes.reduce((n, m) => n + m.indices.length / 3, 0)).toBeLessThanOrEqual(GRILLE_TRIANGLE_BUDGET);
        const bounds = meshBounds(meshes);
        expect(bounds.min[0]).toBeGreaterThanOrEqual(-((values.width as number) ?? 0.6) / 2 - 0.001);
        expect(bounds.max[0]).toBeLessThanOrEqual(((values.width as number) ?? 0.6) / 2 + 0.001);
      }
    });
  }

  it('shares the full designer with lower / bumper intakes, and loads every legacy style', () => {
    expect(side_intake.paramDefs.filter((d) => d.id !== 'canopy').map((d) => d.id)).toEqual(grille.paramDefs.map((d) => d.id));
    for (const shape of ['rect', 'trapezoid', 'oval', 'hex', 'twin']) for (const style of ['bars', 'slats', 'mesh', 'eggcrate', 'honeycomb', 'solid']) {
      for (const mesh of side_intake.build({ shape, style, frame: 0.014, finish: 'chrome', count: 12, canopy: true }, [1, 1, 1])) assertValidMesh(mesh);
    }
  });

  it('open has no backing or infill; material and frame choices remain distinct', () => {
    const open = grille.build({ style: 'open', frameStyle: 'chrome', material: 'carbon' }, [1, 1, 1]);
    expect(open.map((m) => m.material)).toEqual(['trim_chrome']);
    for (const [choice, expected] of [['blackGloss', 'grille_mesh'], ['blackMatte', 'trim_black'], ['chrome', 'trim_chrome'], ['body', 'paint'], ['carbon', 'carbon']]) {
      const meshes = grille.build({ style: 'bars', material: choice, frameStyle: 'none' }, [1, 1, 1]);
      expect(new Set(meshes.map((m) => m.material))).toEqual(new Set([expected, 'trim_black']));
    }
    expect(grille.build({ style: 'solid' }, [1, 1, 1]).some((m) => m.material === 'trim_chrome')).toBe(true);
  });

  it('accepts concave freeform editing and rejects malformed/self-crossing outlines', () => {
    const concave = [[-1, -1], [1, -1], [1, 1], [0, 0.1], [-1, 1]];
    expect(parseGrillePoints(JSON.stringify(concave))).toEqual(concave);
    expect(parseGrillePoints('broken').length).toBeGreaterThanOrEqual(3);
    expect(parseGrillePoints('[[-1,-1],[1,1],[-1,1],[1,-1]]')).not.toEqual([[-1, -1], [1, 1], [-1, 1], [1, -1]]);
    for (const [style] of GRILLE_PATTERNS) for (const mesh of grille.build({ shape: 'freeform', freeformPoints: JSON.stringify(concave), style }, [1.5, 0.5, 2])) assertValidMesh(mesh);
    expect(grilleOutline('twin')).toHaveLength(2);
    expect(grilleOutline('splitHorizontal')).toHaveLength(2);
  });

  it('badge position, bar depth, angle and density change meshes', () => {
    const base = grille.build({ style: 'bars', material: 'carbon', badge: true }, [1, 1, 1]);
    for (const values of [{ badgeX: 0.8 }, { badgeY: 0.8 }, { depth: 0.1 }, { angle: 25 }, { count: 25 }] as Values[]) {
      const changed = grille.build({ style: 'bars', material: 'carbon', badge: true, ...values }, [1, 1, 1]);
      expect(changed.map((m) => Array.from(m.positions))).not.toEqual(base.map((m) => Array.from(m.positions)));
    }
  });

  it('body-opening fit follows body width, grille size and grille height without changing saved fixtures', () => {
    const design = createDefaultDesign(), inst = instance({ shape: 'bodyOpening', style: 'bars' });
    const surface = buildBody(design).surface, original = JSON.stringify(inst);
    const a = resolveGrillePlacement(design, surface, inst);
    const larger = structuredClone(design);
    larger.body.values['size.width'] = 2.4;
    larger.body.values['nose.grilleSize'] = 0.9;
    larger.body.values['nose.grilleHeight'] = 0.9;
    const b = resolveGrillePlacement(larger, surface, inst);
    expect(b.values.width).toBeGreaterThan(a.values.width as number);
    expect(b.values.height).toBeGreaterThan(a.values.height as number);
    expect(b.anchor).not.toEqual(a.anchor);
    expect(JSON.stringify(inst)).toBe(original);
    expect(resolveGrillePlacement(design, surface, instance({ shape: 'hex' })).values.shape).toBe('hex');
  });

  it('places a grille with curvature against the body and allows a rigid flat option', () => {
    const design = createDefaultDesign(), surface = mockSurface();
    const inst = instance({ style: 'bars', curvature: 1, width: 0.45, height: 0.2 });
    design.fixtures = [inst];
    const curved = buildFixtures(design, surface);
    design.fixtures = [{ ...inst, values: { ...inst.values, curvature: 0 } }];
    const flat = buildFixtures(design, surface);
    for (const mesh of curved) assertValidMesh(mesh);
    expect(curved.map((m) => Array.from(m.positions))).not.toEqual(flat.map((m) => Array.from(m.positions)));
    const frame = fixtureFrame(surface, inst.anchor.u, inst.anchor.v);
    // Anchor itself is on the current body (fixtures are never positioned in fixed vehicle coordinates).
    expect(frame.origin).toEqual(surface.pointAt(inst.anchor.u, inst.anchor.v).position);
    expect(resolveGrilleConform({ curvature: 0 })).toBe(0);
    expect(resolveGrilleConform({ curvature: 1 })).toBeGreaterThan(0.1);
  });

  it('body-opening size still follows sliders when its position is moved manually', () => {
    const design = createDefaultDesign(), surface = mockSurface();
    const inst = instance({ shape: 'bodyOpening', fitOpening: false, width: 0.1, height: 0.03 });
    const fit = resolveGrillePlacement(design, surface, inst);
    expect(fit.anchor).toEqual(inst.anchor);
    expect(fit.values.width).toBeGreaterThan(inst.values.width as number);
    expect(fit.values.height).toBeGreaterThan(inst.values.height as number);
    expect(grille.paramDefs.find((p) => p.id === 'fitOpening')?.visible?.({ shape: 'hex' })).toBe(false);
  });

  it('caps dense maximum-complexity freeform patterns before surface tessellation', () => {
    const star = JSON.stringify(Array.from({ length: 32 }, (_, i) => {
      const r = i % 2 ? 0.2 : 1, a = i * Math.PI / 16;
      return [r * Math.cos(a), r * Math.sin(a)];
    }));
    for (const [style] of GRILLE_PATTERNS) {
      const meshes = grille.build({ shape: 'freeform', freeformPoints: star, style, width: 2.8, height: 1.2, count: 40 }, [1, 1, 1]);
      for (const mesh of meshes) assertValidMesh(mesh);
      expect(meshes.reduce((n, m) => n + m.indices.length / 3, 0)).toBeLessThanOrEqual(GRILLE_TRIANGLE_BUDGET);
    }
  });

  it('body-opening fixtures resolve to the real nose after a body slider change', () => {
    const design = createDefaultDesign();
    const surface = buildBody(design).surface;
    const fit = resolveGrillePlacement(design, surface, instance({ shape: 'bodyOpening' }));
    const p = surface.pointAt(fit.anchor.u, fit.anchor.v);
    expect(p.normal[1]).toBeLessThan(-0.4);
    expect(Math.abs(p.position[0])).toBeLessThan(0.03);
  });
});
