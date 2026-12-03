import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Euler, EventDispatcher, Matrix4, Object3D, PerspectiveCamera, Quaternion, Scene } from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { createDefaultDesign } from '../src/core/pipeline';
import type { FixtureInstance } from '../src/core/design';
import { FixtureEditor } from '../src/ui/viewport/fixture-editor';
import * as app from '../src/ui/state/app';
import { frameMatrix, type FixtureFrame } from '../src/parts/fixture-transform';

class Element extends EventTarget {
  style = { touchAction: '' };
  getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; }
}
const baseFrame: FixtureFrame = { origin: [0, -2, .7], x: [1, 0, 0], y: [0, 0, 1], z: [0, -1, 0] };
const instance: FixtureInstance = { id: 'a', type: 'badge', values: {}, anchor: { u: .01, v: .3 }, offset: 0, rotation: 0, scale: [1, 1, 1], mirror: true };
let editor: FixtureEditor | null;
let pending: Map<number, FrameRequestCallback>;
let n = 0;
const flush = () => { const callbacks = [...pending.values()]; pending.clear(); callbacks.forEach((f) => f(0)); };
beforeEach(() => {
  const d = createDefaultDesign(); d.fixtures = [instance]; app.designStore.reset(d);
  pending = new Map();
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => { pending.set(++n, f); return n; });
  vi.stubGlobal('cancelAnimationFrame', (i: number) => pending.delete(i));
});
afterEach(() => { editor?.dispose(); editor = null; vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function setup(mode: 'translate' | 'rotate' | 'scale' = 'translate', refine?: (f: FixtureInstance, delta: Matrix4) => void) {
  const scene = new Scene(), camera = new PerspectiveCamera(40, 4 / 3, .05, 100);
  const orbit = Object.assign(new EventDispatcher<{ change: {} }>(), { enabled: true });
  const preview = vi.fn();
  editor = new FixtureEditor(scene, camera, new Element() as unknown as HTMLElement, orbit as unknown as OrbitControls, () => {},
    (x, y) => x > 900 ? null : ({ point: [x, -2, y] }), (x, y) => [x, -2, y], preview, refine);
  editor.setState(app.designStore.design, 'a', baseFrame, true, mode);
  const adapter = editor as unknown as { gizmo: TransformControls; anchor: Object3D };
  const begin = () => { adapter.gizmo.axis = 'X'; adapter.gizmo.dragging = true; adapter.gizmo.dispatchEvent({ type: 'mouseDown', mode }); };
  const change = () => adapter.gizmo.dispatchEvent({ type: 'objectChange' });
  const end = async () => { adapter.gizmo.pointerUp({ x: 0, y: 0, button: 0 } as PointerEvent); await Promise.resolve(); await Promise.resolve(); };
  return { ...adapter, orbit, preview, begin, change, end };
}

describe('blended live preview', () => {
  it('asks for the blended shape at most once per interval, never per move, and adds no history', async () => {
    vi.useFakeTimers();
    try {
      const refine = vi.fn(); const { anchor, begin, change, end } = setup('translate', refine);
      const before = app.designStore.design; begin();
      for (let i = 1; i <= 40; i++) { anchor.position.x += .01; change(); vi.advanceTimersByTime(10); }
      // 400 ms of pointer movement: one request per ~120 ms, far fewer than the 40 moves
      expect(refine.mock.calls.length).toBeGreaterThanOrEqual(2); expect(refine.mock.calls.length).toBeLessThanOrEqual(4);
      expect(refine.mock.calls[0][0].id).toBe('a');
      expect(app.designStore.design).toBe(before); expect(app.designStore.state.get().canUndo).toBe(false);
      await end(); const n = refine.mock.calls.length; vi.advanceTimersByTime(1000);
      expect(refine.mock.calls.length).toBe(n); // nothing pending after release
    } finally { vi.useRealTimers(); }
  });
});

describe('fixture gizmo and pointer adapter', () => {
  it('translates in the surface frame and commits one undo per gizmo drag', async () => {
    const { anchor, gizmo, orbit, preview, begin, change, end } = setup();
    vi.spyOn(app, 'projectPoint').mockImplementation(async (p) => ({ u: .4, v: .35, position: p, normal: [0, -1, 0], fixtureFrame: baseFrame }));
    const before = app.designStore.design; begin(); expect(gizmo.dragging).toBe(true); expect(orbit.enabled).toBe(false);
    anchor.position.x += .2; change(); anchor.position.z += .1; change();
    expect(app.designStore.design).toBe(before); expect(preview).toHaveBeenCalled();
    await end(); await Promise.resolve(); await Promise.resolve();
    // the dragged offset is converted to the nearest surface point: it never stays in mid-air
    expect(app.designStore.design.fixtures[0].anchor).toEqual({ u: .4, v: .35 });
    expect(app.designStore.design.fixtures[0].localOffset).toEqual([0, 0, 0]);
    app.designStore.undo(); expect(app.designStore.design).toBe(before); expect(app.designStore.state.get().canUndo).toBe(false);
    expect(orbit.enabled).toBe(true);
  });
  it('supports XYZ rotation and independent scale', async () => {
    let s = setup('rotate'); s.begin();
    const q = new Quaternion().setFromRotationMatrix(new Matrix4().fromArray(frameMatrix(baseFrame)));
    s.anchor.quaternion.copy(q.multiply(new Quaternion().setFromEuler(new Euler(.3, -.5, .8, 'XYZ')))); s.change(); await s.end();
    const rotation = app.designStore.design.fixtures[0].rotation3!;
    [.3, -.5, .8].forEach((v, i) => expect(rotation[i]).toBeCloseTo(v * 180 / Math.PI));
    editor!.dispose(); s = setup('scale'); s.begin(); s.anchor.scale.set(12, -.001, 2.3); s.change(); await s.end();
    expect(app.designStore.design.fixtures[0].scale).toEqual([10, .01, 2.3]);
  });
  it('snaps to the actual cursor surface, uses final release and mirrors cursor movement', async () => {
    const { preview } = setup(); const before = app.designStore.design;
    const project = vi.spyOn(app, 'projectPoint').mockImplementation(async (p) => ({ u: .6, v: .8, position: p, normal: [0, -1, 0], fixtureFrame: { ...baseFrame, origin: p } }));
    editor!.beginSurface('a', true, 1, 0);
    editor!.moveSurface(2, 1, false); flush(); await Promise.resolve();
    editor!.moveSurface(3, 2, false); await editor!.endSurface();
    expect(project).toHaveBeenLastCalledWith([-3, -2, 2]);
    expect(app.designStore.design.fixtures[0].anchor).toEqual({ u: .6, v: .8 });
    expect(preview).toHaveBeenCalled(); app.designStore.undo(); expect(app.designStore.design).toBe(before);
  });
  it('keeps the last valid pending surface hit when released off the body', async () => {
    setup(); vi.spyOn(app, 'projectPoint').mockImplementation(async (p) => ({ u: .2, v: .4, position: p, normal: [0, -1, 0], fixtureFrame: baseFrame }));
    editor!.beginSurface('a', false, 0, 0); editor!.moveSurface(1, 1, false); flush();
    editor!.moveSurface(999, 999, false); await editor!.endSurface();
    expect(app.designStore.design.fixtures[0].anchor).toEqual({ u: .2, v: .4 });
  });
  it('surface-dragging a body-opening grille switches to a custom anchor', async () => {
    const d = createDefaultDesign(); d.fixtures = [{ ...instance, type: 'grille', values: { shape: 'bodyOpening', fitOpening: true } }]; app.designStore.reset(d);
    setup(); vi.spyOn(app, 'projectPoint').mockImplementation(async (p) => ({ u: .4, v: .7, position: p, normal: [0, -1, 0], fixtureFrame: { ...baseFrame, origin: p } }));
    editor!.beginSurface('a', false, 0, 0); editor!.moveSurface(1, 1, false); await editor!.endSurface();
    expect(app.designStore.design.fixtures[0].anchor).toEqual({ u: .4, v: .7 });
    expect(app.designStore.design.fixtures[0].values.fitOpening).toBe(false);
  });
  it('Alt-drag (free) never leaves the body: it is projected to the nearest surface point, even when the ray misses', async () => {
    setup(); const before = app.designStore.design;
    const project = vi.spyOn(app, 'projectPoint').mockImplementation(async (p) => ({ u: .3, v: .6, position: p, normal: [0, -1, 0], fixtureFrame: { ...baseFrame, origin: p } }));
    editor!.beginSurface('a', false, 0, 0); editor!.moveSurface(.5, .25, true); flush(); await Promise.resolve(); await editor!.endSurface();
    expect(project).toHaveBeenCalled();
    expect(app.designStore.design.fixtures[0].anchor).toEqual({ u: .3, v: .6 });
    expect(app.designStore.design.fixtures[0].localOffset).toEqual([0, 0, 0]);
    app.designStore.undo(); expect(app.designStore.design).toBe(before);
    editor!.setState(before, 'a', baseFrame, true, 'translate');
    let resolve!: (p: Awaited<ReturnType<typeof app.projectPoint>>) => void;
    project.mockImplementation(() => new Promise((r) => { resolve = r; }));
    editor!.beginSurface('a', false, 0, 0); editor!.moveSurface(.5, .25, false); flush(); editor!.cancelDrag();
    resolve({ u: .9, v: .1, position: [0, 0, 0], normal: [0, 0, 1], fixtureFrame: baseFrame }); await Promise.resolve();
    expect(app.designStore.design).toBe(before); expect(app.designStore.state.get().canUndo).toBe(false);
  });
});
