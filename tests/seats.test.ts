import { describe, expect, it } from 'vitest';
import type { CarDesign } from '../src/core/design';
import { assertValidMesh, meshBounds, type MeshData } from '../src/core/mesh';
import { mockLayout } from '../src/core/mock-surface';
import { defaultsOf } from '../src/core/params';
import { Kit } from '../src/parts/geom';
import { buildInterior, buildSeats, interiorParamDefs } from '../src/parts/interior';

const build = (front: string, rear: string, trim = 'plain'): MeshData[] => {
  const layout = mockLayout();
  layout.seats.push([0.37, 1.0, 0.45], [-0.37, 1.0, 0.45]);
  const d = { fixtures: [], wheels: {}, paint: {}, body: { template: 'coupe' }, interior: { ...defaultsOf(interiorParamDefs), 'seats.front': front, 'seats.rear': rear, 'seats.trim': trim } } as unknown as CarDesign;
  return buildInterior(d, layout);
};
const tris = (ms: MeshData[]) => ms.reduce((s, m) => s + m.indices.length / 3, 0);
const sig = (ms: MeshData[]) => {
  const b = meshBounds(ms);
  return [tris(ms), ...b.min, ...b.max].map((n) => Math.round(n * 1000)).join(',');
};

describe('seat styles', () => {
  const styles = ['bucket', 'comfort', 'bench', 'racing'];
  it('every front and rear style produces a distinct, valid shape', () => {
    for (const side of [0, 1]) {
      const sigs = styles.map((s) => {
        const ms = build(side ? 'none' : s, side ? s : 'none');
        for (const m of ms) assertValidMesh(m);
        return sig(ms);
      });
      expect(new Set(sigs).size).toBe(styles.length);
    }
  });
  it('triangle counts stay reasonable', () => {
    for (const s of styles) for (const t of ['plain', 'contrast', 'quilted']) expect(tris(build(s, s, t))).toBeLessThan(40000);
  });
  it('bolsters, materials and proportions differ by type', () => {
    const only = (s: string, trim = 'plain'): MeshData[] => {
      const layout = mockLayout();
      const k = new Kit('t');
      buildSeats(k, layout, { ...defaultsOf(interiorParamDefs), 'seats.front': s, 'seats.rear': 'none', 'seats.trim': trim } as never);
      return k.done('s');
    };
    const dims = (s: string) => {
      const b = meshBounds(only(s));
      return { w: b.max[0] - b.min[0], h: b.max[2] - b.min[2], d: b.max[1] - b.min[1] };
    };
    // frontmost reach of the back-rest side wings: height of the tallest wall above the cushion
    const mats = (s: string) => only(s).map((m) => m.material);
    expect(mats('racing')).toContain('carbon');
    expect(mats('racing')).toContain('trim_black');
    for (const s of ['bucket', 'comfort', 'bench']) expect(mats(s)).not.toContain('carbon');
    const D = Object.fromEntries(styles.map((s) => [s, dims(s)]));
    expect(D.bench.h).toBeLessThan(D.comfort.h);
    expect(D.racing.h).toBeLessThan(D.bucket.h + 0.03); // shell never towers over the sport bucket
    expect(D.racing.w).toBeLessThan(D.comfort.w);
    expect(tris(only('racing'))).toBeGreaterThan(tris(only('bench')));
    expect(tris(only('comfort'))).toBeGreaterThan(tris(only('bench')));
  });
  it('trim option changes the geometry', () => {
    for (const s of ['bucket', 'comfort', 'bench']) {
      const a = tris(build(s, s, 'plain'));
      expect(tris(build(s, s, 'contrast'))).not.toBe(a);
      expect(tris(build(s, s, 'quilted'))).not.toBe(a);
    }
  });
});

describe('seats fit every body type', () => {
  it('seat meshes stay inside the cabin box in x for all styles', async () => {
    const { BODY_TYPES, buildBody } = await import('../src/body');
    const { createDefaultDesign } = await import('../src/core/pipeline');
    const bad: string[] = [];
    for (const t of BODY_TYPES) {
      const d = createDefaultDesign(t.id);
      const layout = buildBody(d).surface.layout;
      for (const s of ['bench', 'comfort', 'bucket', 'racing']) {
        const k = new Kit('t');
        buildSeats(k, layout, { ...defaultsOf(interiorParamDefs), 'seats.front': s, 'seats.rear': s } as never);
        const b = meshBounds(k.done('s'));
        const over = Math.max(layout.cabin.min[0] - b.min[0], b.max[0] - layout.cabin.max[0]);
        if (over > 0.005) bad.push(`${t.id}/${s} +${over.toFixed(3)}`);
        const hi = b.max[2] - (layout.cabin.max[2] - 0.05);
        if (hi > 0.002) bad.push(`${t.id}/${s} top +${hi.toFixed(3)}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
