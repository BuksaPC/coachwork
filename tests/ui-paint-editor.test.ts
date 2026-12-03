/** Pointer adapter tested without a browser/dev server or WebGL. */
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { attachPaintEditor, relocatePaintPoints } from '../src/ui/viewport/paint-editor';
import type { SceneController } from '../src/ui/viewport/scene';
import { designStore, ui } from '../src/ui/state/app';
import { paintTool } from '../src/ui/state/paint';
import { createDefaultDesign } from '../src/core/pipeline';
const base = createDefaultDesign();
class Element extends EventTarget {
  setPointerCapture() { }
}
let cleanup: () => void;
let win: EventTarget, el: Element;
let scene: {
  renderer: {
    domElement: Element;
  };
  controls: {
    enabled: boolean;
  };
  pickAny: ReturnType<typeof vi.fn>;
  previewPaint: ReturnType<typeof vi.fn>;
};
let frames: Map<number, FrameRequestCallback>, n = 0;
function pointer(type: string, x = .2, y = .5, button = 0) { const e = new Event(type, { cancelable: true }); Object.assign(e, { clientX: x, clientY: y, button, pointerId: 1 }); (type === 'pointerdown' || type === 'pointercancel' ? el : win).dispatchEvent(e); }
beforeEach(() => {
  win = new EventTarget();
  el = new Element();
  frames = new Map();
  vi.stubGlobal('window', win);
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => { frames.set(++n, f); return n; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  designStore.reset(base);
  ui.patch({ tab: 'paint' });
  paintTool.patch({ target: 'hood', tool: 'brush', selectedLayer: null });
  scene = { renderer: { domElement: el }, controls: { enabled: true }, pickAny: vi.fn((x: number, y: number) => ({ paintTarget: 'hood', paintPoint: [x, y] })), previewPaint: vi.fn() };
  cleanup = attachPaintEditor(scene as unknown as SceneController);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it('selects parts and leaves right-drag/empty space for orbit', () => {
  paintTool.patch({ tool: 'select' });
  pointer('pointerdown');
  expect(paintTool.get().target).toBe('hood');
  expect(designStore.design).toBe(base);
  pointer('pointerdown', .2, .5, 2);
  expect(scene.controls.enabled).toBe(true);
  scene.pickAny.mockReturnValue(null);
  pointer('pointerdown');
  expect(scene.controls.enabled).toBe(true);
});
it('previews at most once per frame and commits one editable stroke only on release', () => {
  pointer('pointerdown');
  expect(scene.controls.enabled).toBe(false);
  pointer('pointermove', .4);
  pointer('pointermove', .6);
  expect(frames.size).toBe(1);
  expect(designStore.design).toBe(base);
  expect(designStore.state.get().canUndo).toBe(false);
  pointer('pointerup', .8);
  expect(scene.controls.enabled).toBe(true);
  expect(frames.size).toBe(0);
  expect(designStore.design.artwork?.layers[0].points).toEqual([[.2, .5], [.4, .5], [.6, .5], [.8, .5]]);
  designStore.undo();
  expect(designStore.design).toBe(base);
  expect(designStore.state.get().canUndo).toBe(false);
});
it('cancels pointer/tool-tab/stale-design edits without overwriting another edit', () => {
  pointer('pointerdown');
  pointer('pointercancel');
  expect(designStore.design).toBe(base);
  expect(scene.controls.enabled).toBe(true);
  pointer('pointerdown');
  ui.patch({ tab: 'body' });
  pointer('pointerup');
  expect(designStore.design).toBe(base);
  ui.patch({ tab: 'paint' });
  pointer('pointerdown');
  const next = { ...base, meta: { ...base.meta, name: 'Other edit' } };
  designStore.commit(next);
  pointer('pointerup');
  expect(designStore.design).toBe(next);
  expect(scene.controls.enabled).toBe(true);
});
it('stores a stripe as two endpoints, not a brush polyline', () => {
  paintTool.patch({ tool: 'line' });
  pointer('pointerdown');
  pointer('pointermove', .4);
  pointer('pointermove', .6);
  pointer('pointerup', .8);
  expect(designStore.design.artwork?.layers[0].points).toEqual([[.2, .5], [.8, .5]]);
});
it('keeps moved artwork inside its panel without distorting the shape', () => {
  const moved=relocatePaintPoints([[.2,.3],[.6,.7]], [.9,.9]);
  expect(moved[0][0]).toBeCloseTo(.6); expect(moved[0][1]).toBeCloseTo(.6); expect(moved[1]).toEqual([1,1]);
  expect(relocatePaintPoints([], [2,-1])).toEqual([[1,0]]);
});
