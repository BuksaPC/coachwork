/** Real three.js gizmo adapter, driven headlessly: no renderer, browser server or Playwright. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventDispatcher, Object3D, PerspectiveCamera, Points, Scene } from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { buildShape, SCULPT_LEVEL } from '../src/body/build';
import { selectionCentroid, smartSelect, transformSelection } from '../src/body/select-morph';
import { createDefaultDesign } from '../src/core/pipeline';
import { MorphEditor } from '../src/ui/viewport/morph-editor';
import { designStore, ui } from '../src/ui/state/app';
import { applyNumericMorph, commitMorph } from '../src/ui/state/morph-ops';

class Element extends EventTarget {
  style = { touchAction: '' };
  getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; }
}
const base = createDefaultDesign();
const shape = buildShape(base, SCULPT_LEVEL);
const ids = smartSelect(shape.grid, 'hood panel', 'L');
const settings = { ...ui.get().morph, ids, falloff: 0.1 };
let editor: MorphEditor | null = null;
let pending: Map<number, FrameRequestCallback>;
let counter = 0;
const flush = () => { const fs = [...pending.values()]; pending.clear(); fs.forEach((f) => f(0)); };

beforeEach(() => {
  designStore.reset(base);
  ui.patch({ morph: settings, lastMorph: null });
  pending = new Map();
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => { pending.set(++counter, f); return counter; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => pending.delete(id));
});
afterEach(() => { editor?.dispose(); editor = null; vi.unstubAllGlobals(); });
function setup() {
  const scene = new Scene(), camera = new PerspectiveCamera(40, 4 / 3, 0.05, 100);
  camera.up.set(0, 0, 1); camera.position.set(6, 0, 0.9); camera.lookAt(0, 0, 0.9); camera.updateMatrixWorld();
  const orbit = Object.assign(new EventDispatcher<{ change: {} }>(), { enabled: true });
  const visibility = vi.fn();
  editor = new MorphEditor(scene, camera, new Element() as unknown as HTMLElement, orbit as unknown as OrbitControls, () => {}, visibility);
  editor.setState(base, settings, null, true, true);
  // Drive the public TransformControls events exactly as its pointer handler does.
  const adapter = editor as unknown as { gizmo: TransformControls; anchor: Object3D };
  const begin = () => { adapter.gizmo.axis = 'Z'; adapter.gizmo.dragging = true; adapter.gizmo.dispatchEvent({ type: 'mouseDown', mode: 'translate' }); };
  const move = (z: number) => { adapter.anchor.position.z += z; adapter.gizmo.dispatchEvent({ type: 'objectChange' }); };
  const end = () => adapter.gizmo.pointerUp({ x: 0, y: 0, button: 0 } as PointerEvent);
  return { scene, camera, orbit, visibility, ...adapter, begin, move, end };
}

describe('Select & Morph renderer adapter', () => {
  it('box/paint picking selects only the frontmost, camera-facing shell, including in coarse mode', () => {
    setup();
    const box = [[0, 0], [800, 0], [800, 600], [0, 600]] as [number, number][];
    const hits = editor!.pickPolygon(box);
    expect(hits.length).toBeGreaterThan(100);
    expect(hits.every((i) => shape.grid.pos[i * 3] > -0.1)).toBe(true);
    // A paint dab and a tiny box go through the same visibility-tested adapter.
    expect(editor!.pickPaint(400, 300).length).toBeGreaterThan(0);
    expect(editor!.pickPolygon([[900, 0], [1000, 0], [1000, 100]])).toEqual([]);
    editor!.setState(base, { ...settings, coarse: true }, null, true, true);
    const coarse = editor!.pickPolygon(box);
    expect(coarse.length).toBeGreaterThan(0); expect(coarse.length).toBeLessThan(hits.length);
    expect(coarse.every((i) => Math.floor(i / shape.grid.V) % 4 === 0 && i % shape.grid.V % 4 === 0)).toBe(true);
  });

  it('previews a full shell without touching design/history, then commits once on release', () => {
    const s = setup();
    expect(editor!.handlesPointer()).toBe(false);
    s.begin(); expect(editor!.dragging).toBe(true); expect(s.orbit.enabled).toBe(false);
    s.move(0.01); s.move(0.01); s.move(0.01);
    expect(pending.size).toBe(1); // preview work is frame-throttled
    flush();
    expect(s.visibility).toHaveBeenLastCalledWith(true);
    expect(designStore.design).toBe(base); expect(designStore.state.get().canUndo).toBe(false);
    s.end();
    expect(s.visibility).toHaveBeenLastCalledWith(false);
    expect(s.orbit.enabled).toBe(true); expect(editor!.dragging).toBe(false);
    expect(ui.get().lastMorph?.after).toBe(designStore.design.body.sculpt);
    const expected = transformSelection(base, shape, ids, settings.falloff, settings.curve, { kind: 'translate', delta: [0, 0, 0.03], symmetric: true }, { creases: settings.creases, clamp: settings.clamp });
    expect(designStore.design.body.sculpt).toEqual(expected);
    designStore.undo(); expect(designStore.design).toBe(base); expect(designStore.state.get().canUndo).toBe(false);
    designStore.redo(); expect(designStore.design.body.sculpt).toEqual(expected);
  });

  it('flushes the final preview on release and discards Escape/cancel and stale drags', () => {
    const s = setup(); s.begin(); s.move(0.03); // no animation frame yet
    s.end(); expect(designStore.design).not.toBe(base); expect(pending.size).toBe(0);
    designStore.reset(base); editor!.setState(base, settings, null, true, true);
    s.begin(); s.move(0.01); editor!.cancelDrag(); flush(); s.end();
    expect(designStore.design).toBe(base); expect(s.gizmo.dragging).toBe(false); expect(editor!.dragging).toBe(false);
    s.begin(); s.move(0.02);
    designStore.commit({ ...base, meta: { ...base.meta, name: 'Changed during drag' } });
    // Even if a release beats Preact's effect, commitMorph rejects the stale snapshot.
    s.end(); expect(designStore.design.meta.name).toBe('Changed during drag'); expect(designStore.design.body.sculpt).toBe(base.body.sculpt);
    s.begin(); s.move(0.01); editor!.setState(designStore.design, settings, null, true, false);
    expect(editor!.dragging).toBe(false); expect(s.gizmo.enabled).toBe(false); expect(s.gizmo.object).toBeUndefined();
  });

  it('rebuilds when re-entering after inactive slider edits, and obeys axis/normal controls', () => {
    const s = setup();
    editor!.setState(base, settings, null, true, false);
    const changed = { ...base, body: { ...base.body, values: { ...base.body.values, 'size.wheelbase': 3.2 } } };
    editor!.setState(changed, settings, null, true, false);
    editor!.setState(changed, settings, 'x', true, true);
    expect(s.anchor.position.toArray()).toEqual(selectionCentroid(buildShape(changed, SCULPT_LEVEL).grid, ids));
    expect(s.gizmo.showX).toBe(true); expect(s.gizmo.showY).toBe(false); expect(s.gizmo.showZ).toBe(false);
    editor!.setState(changed, { ...settings, transform: 'normal' }, 'x', true, true);
    expect(s.gizmo.getMode()).toBe('translate'); expect(s.gizmo.space).toBe('local');
    expect(s.gizmo.showX).toBe(false); expect(s.gizmo.showZ).toBe(true);
    // Overlay updates when orbiting so X-ray/wireframe do not expose far-side dots.
    const dots = s.scene.children.find((o) => o instanceof Points) as Points;
    const old = dots.geometry;
    s.camera.position.set(-6, 0, 0.9); s.camera.lookAt(0, 0, 0.9); s.orbit.dispatchEvent({ type: 'change' });
    expect(dots.geometry).not.toBe(old);
  });

  it('numeric transforms use the same one-commit path, reject stale snapshots and ignore zero movement', () => {
    const before = designStore.state.get().rev;
    commitMorph(base, base.body.sculpt); expect(designStore.state.get().rev).toBe(before);
    applyNumericMorph({ kind: 'translate', delta: [0, 0, 0.03], axis: 'z', symmetric: true });
    const edited = designStore.design;
    expect(edited).not.toBe(base);
    commitMorph(base, edited.body.sculpt); expect(designStore.design).toBe(edited);
    designStore.undo(); expect(designStore.design).toBe(base); expect(designStore.state.get().canUndo).toBe(false);
  });
});
