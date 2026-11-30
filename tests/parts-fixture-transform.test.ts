import { seatedPose as _sp } from '../src/parts/fixture-transform';
import { describe, expect, it } from 'vitest';
import type { FixtureInstance } from '../src/core/design';
import { assertValidMesh } from '../src/core/mesh';
import { createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import { mockSurface } from '../src/core/mock-surface';
import { buildFixtures, fixtureFrame } from '../src/parts/fixtures';
import { fixtureLocalOffset, fixturePose, fixtureRotation } from '../src/parts/fixture-transform';
import { duplicateFixture } from '../src/ui/state/design-ops';
import { DesignStore } from '../src/ui/state/store';
import { commitFixtureGesture } from '../src/ui/state/fixture-ops';

const instance: FixtureInstance = { id: 'free', type: 'badge', values: {}, anchor: { u: .35, v: .3 }, offset: .02, rotation: 23, scale: [1, 1, 1], mirror: true };
const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 5));

describe('body-relative fixture movement', () => {
  it('keeps the legacy normal-only transform and adds XYZ rotation and tangent offsets', () => {
    const s = mockSurface(), base = fixtureFrame(s, .35, .3);
    const old = fixtureFrame(s, .35, .3, 23, .02), pose = fixturePose(base, instance);
    close(pose.origin, old.origin); close(pose.x, old.x); close(pose.y, old.y); close(pose.z, old.z);
    const f = { ...instance, localOffset: [.13, -.21, .4] as [number, number, number], rotation3: [30, -45, 12] as [number, number, number] };
    close(fixtureLocalOffset(base, fixturePose(base, f).origin, f.offset), f.localOffset);
    expect(fixturePose(base, f).z).not.toEqual(base.z);
    close(fixtureRotation(f), f.rotation3);
  });
  it('mirrors full free transforms exactly with correct triangle winding', () => {
    const d = createDefaultDesign();
    d.fixtures = [{ ...instance, localOffset: [.1, .2, .3], rotation3: [34, -22, 78], scale: [1.4, .6, 1.8] }];
    const meshes = buildFixtures(d, mockSurface());
    const left = meshes.filter((m) => !m.name.startsWith('fx_free_m_'));
    const right = meshes.filter((m) => m.name.startsWith('fx_free_m_'));
    expect(left.length).toBeGreaterThan(0); expect(right.length).toBe(left.length);
    left.forEach((m, j) => {
      const r = right[j]; assertValidMesh(m); assertValidMesh(r);
      for (let i = 0; i < m.positions.length; i += 3) close([...r.positions.slice(i, i + 3)], [-m.positions[i], m.positions[i + 1], m.positions[i + 2]]);
      for (let i = 0; i < m.indices.length; i += 3) close([...r.indices.slice(i, i + 3)], [m.indices[i], m.indices[i + 2], m.indices[i + 1]]);
    });
  });
  it('a fixture never floats: normal local offset is ignored, tangent offsets re-seat on the surface, lift is clamped', () => {
    const d = createDefaultDesign(), surface = mockSurface();
    const f: FixtureInstance = { ...instance, type: 'grille', mirror: false, offset: 0, rotation: 0, values: { curvature: 1 } };
    d.fixtures = [f]; const before = buildFixtures(d, surface);
    // normal-only displacement in localOffset has no effect
    d.fixtures = [{ ...f, localOffset: [0, 0, 3] }]; const up = buildFixtures(d, surface);
    before.forEach((mesh, j) => { for (let i = 0; i < mesh.positions.length; i++) expect(up[j].positions[i]).toBeCloseTo(mesh.positions[i], 5); });
    // a huge lift is clamped
    d.fixtures = [{ ...f, offset: 5 }]; const lifted = buildFixtures(d, surface);
    const maxZ = (ms: typeof before) => Math.max(...ms.map((m) => Math.max(...Array.from({ length: m.positions.length / 3 }, (_, i) => m.positions[i * 3 + 1]))));
    expect(Math.abs(maxZ(lifted) - maxZ(before))).toBeLessThan(0.2);
    // a far slide lands on the surface at the new place
    const seatedPose = _sp;
    const r = seatedPose(surface, f.anchor.u, f.anchor.v, { ...f, localOffset: [0.3, 0.2, 2] });
    const plain = seatedPose(surface, f.anchor.u, f.anchor.v, f);
    const moved = Math.hypot(...[0, 1, 2].map((k) => r.base.origin[k] - plain.base.origin[k]));
    expect(moved).toBeGreaterThan(0.05); expect(moved).toBeLessThan(0.6);
    close(r.pose.origin, r.base.origin); // seated: no normal displacement survives
  });
  it('persists transforms, deep-copies on duplicate and follows changed surface frames', () => {
    const d = createDefaultDesign(); d.fixtures = [{ ...instance, localOffset: [.1, -.2, .3], rotation3: [24, 8, -16] }];
    const loaded = normalizeDesign(JSON.parse(JSON.stringify(d)));
    expect(loaded.fixtures).toEqual(d.fixtures);
    const dup = duplicateFixture(loaded, 'free').design.fixtures[1];
    expect(dup.localOffset).toEqual(d.fixtures[0].localOffset); expect(dup.localOffset).not.toBe(loaded.fixtures[0].localOffset);
    const base = fixtureFrame(mockSurface(), .35, .3), moved = { ...base, origin: base.origin.map((v) => v + 1) as [number, number, number] };
    close(fixturePose(moved, dup).origin, fixturePose(base, dup).origin.map((v) => v + 1));
  });
  it('commits a whole drag once regardless of duration; ignores no-op and stale releases', () => {
    const d = createDefaultDesign(); d.fixtures = [instance]; const store = new DesignStore(d);
    expect(commitFixtureGesture(store, d, 'free', {})).toBe(false);
    expect(commitFixtureGesture(store, d, 'free', { localOffset: [1, 2, 3] })).toBe(true);
    const final = store.design; store.undo(); expect(store.design).toBe(d); expect(store.state.get().canUndo).toBe(false);
    store.redo(); expect(store.design).toBe(final);
    expect(commitFixtureGesture(store, d, 'free', { rotation: 90 })).toBe(false);
  });
});
