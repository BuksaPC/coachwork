/** Real three.js adapter without WebGL, a browser server, or Playwright. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene, Vector3 } from 'three';
import { LineEditor } from '../src/ui/viewport/line-editor';
import { DesignStore } from '../src/ui/state/store';
import { createDefaultDesign } from '../src/core/pipeline';
import { addBodyLine } from '../src/ui/state/line-ops';
import type { Vec3 } from '../src/core/mesh';

const initial = addBodyLine(createDefaultDesign(), 0).design;
let editor: LineEditor;
let pending: Map<number, FrameRequestCallback>;
let counter = 0;
const flush = () => { const frames = [...pending.values()]; pending.clear(); frames.forEach((f) => f(0)); };
beforeEach(() => {
  pending = new Map();
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => { pending.set(++counter, f); return counter; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => pending.delete(id));
});
afterEach(() => { editor?.dispose(); vi.unstubAllGlobals(); });
function setup() {
  const store = new DesignStore(initial), scene = new Scene(), camera = new PerspectiveCamera(40, 4 / 3, 0.05, 100);
  const visibility = vi.fn();
  camera.up.set(0, 0, 1); camera.position.set(6, 0, 1.1); camera.lookAt(0, 0, 1.1); camera.updateMatrixWorld();
  const el = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) } as HTMLElement;
  editor = new LineEditor(scene, camera, el, store, () => {}, visibility);
  editor.setState(initial, 'line1', true);
  const internals = editor as unknown as { handles: { point: Vec3; index: number }[] };
  const p = new Vector3(...internals.handles[1].point).project(camera);
  return { store, scene, camera, visibility, x: (p.x + 1) / 2 * 800, y: (1 - p.y) / 2 * 600 };
}
describe('body-line viewport editor', () => {
  it('previews at most once per frame, leaves history untouched, then commits one undo step', () => {
    const s = setup();
    expect(editor.down(s.x, s.y, false)).toBe(true);
    editor.move(s.x + 12, s.y - 4); editor.move(s.x + 20, s.y - 8);
    expect(pending.size).toBe(1); flush();
    expect(s.visibility).toHaveBeenLastCalledWith(true);
    expect(s.store.design).toBe(initial); expect(s.store.state.get().canUndo).toBe(false);
    editor.up(); expect(s.store.design).not.toBe(initial);
    expect(s.store.design.body.lines![0].points).not.toEqual(initial.body.lines![0].points);
    expect(s.visibility).toHaveBeenLastCalledWith(false);
    s.store.undo(); expect(s.store.design).toBe(initial); expect(s.store.state.get().canUndo).toBe(false);
    s.store.redo(); expect(s.store.design.body.lines![0].points).not.toEqual(initial.body.lines![0].points);
  });
  it('flushes final movement, rejects stale releases and cancels pending previews', () => {
    const s = setup(); editor.down(s.x, s.y, false); editor.move(s.x + 20, s.y);
    editor.up(); expect(s.store.design).not.toBe(initial); expect(pending.size).toBe(0);
    s.store.reset(initial); editor.setState(initial, 'line1', true);
    editor.down(s.x, s.y, false); editor.move(s.x + 20, s.y); editor.cancel(); flush(); editor.up();
    expect(s.store.design).toBe(initial);
    editor.down(s.x, s.y, false); editor.move(s.x + 30, s.y); flush();
    const changed = { ...initial, meta: { ...initial.meta, name: 'Changed while dragging' } }; s.store.commit(changed);
    editor.up(); expect(s.store.design).toBe(changed);
    editor.setState(initial, 'line1', true); editor.down(s.x, s.y, false); editor.move(s.x + 10, s.y);
    editor.setState(changed, 'line1', false); flush(); editor.up(); expect(s.store.design).toBe(changed);
  });
  it('appends surface UV points only while drawing and ignores empty space', () => {
    const s = setup(); expect(editor.down(s.x, s.y - 20, true)).toBe(true);
    const points = s.store.design.body.lines![0].points;
    expect(points).toHaveLength(4); expect(points[3].every((v) => v >= 0 && v <= 1)).toBe(true);
    editor.setState(s.store.design, 'line1', true);
    expect(editor.down(-500, -500, true)).toBe(false);
    expect(editor.down(-500, -500, false)).toBe(false);
  });
});
