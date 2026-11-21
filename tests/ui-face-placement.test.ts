import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { createDefaultDesign } from '../src/core/pipeline';
import { mockLayout } from '../src/core/mock-surface';
import type { FixtureInstance } from '../src/core/design';
import type { BuiltLite } from '../src/ui/build/types';
import type { FixtureFrame } from '../src/parts/fixture-transform';
import { FacePlacementControls } from '../src/ui/tabs/FixturesTab';
import { buildStore, designStore, service } from '../src/ui/state/app';

vi.mock('../src/ui/state/app', async () => {
  const { DesignStore, Store } = await import('../src/ui/state/store');
  const { createDefaultDesign } = await import('../src/core/pipeline');
  return { designStore: new DesignStore(createDefaultDesign()), buildStore: new Store({ car: null }), notify: vi.fn(), service: { project: vi.fn() }, ui: new Store({}) };
});
class FNode {
  nodeType = 1; childNodes: FNode[] = []; parentNode: FNode | null = null; attrs: Record<string, string> = {};
  listeners: Record<string, ((this: FNode, e: unknown) => void)[]> = {}; style: Record<string, unknown> = { setProperty() {}, removeProperty() {} }; data = '';
  [k: string]: unknown;
  constructor(public nodeName: string, nodeType = 1) { this.nodeType = nodeType; this.localName = nodeName.toLowerCase(); }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling(): FNode | null { const p = this.parentNode; return p ? p.childNodes[p.childNodes.indexOf(this) + 1] ?? null : null; }
  get textContent(): string { return this.nodeType === 3 ? this.data : this.childNodes.map((c) => c.textContent).join(''); }
  appendChild(c: FNode) { return this.insertBefore(c, null); }
  insertBefore(c: FNode, ref: FNode | null) {
    c.parentNode?.removeChild(c);
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(c); else this.childNodes.splice(i, 0, c);
    c.parentNode = this; return c;
  }
  removeChild(c: FNode) { this.childNodes.splice(this.childNodes.indexOf(c), 1); c.parentNode = null; return c; }
  setAttribute(k: string, v: unknown) { this.attrs[k] = String(v); }
  removeAttribute(k: string) { delete this.attrs[k]; }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  addEventListener(n: string, f: (this: FNode, e: unknown) => void) { (this.listeners[n] ??= []).push(f); }
  removeEventListener(n: string, f: (this: FNode, e: unknown) => void) { this.listeners[n] = (this.listeners[n] ?? []).filter((x) => x !== f); }
  all(): FNode[] { return this.childNodes.flatMap((c) => [c, ...c.all()]); }
  find(pred: (n: FNode) => boolean) { return this.all().find(pred); }
  get ownerSVGElement(): FNode | null { return this.parentNode?.nodeName === 'svg' ? this.parentNode : this.parentNode?.ownerSVGElement ?? null; }
  getBoundingClientRect() { return { width: 240, height: 240, left: 0, top: 0 }; }
  setPointerCapture() {}
  fire(name: string, props: Record<string, unknown> = {}, target: Record<string, unknown> = {}) {
    const ev = { type: name, target: Object.assign(this, target), currentTarget: this, key: '', preventDefault() {}, ...props };
    act(() => { for (const [k, fs] of Object.entries(this.listeners)) if (k.toLowerCase() === name.toLowerCase()) for (const f of fs) f.call(this, { ...ev, type: k }); });
  }
}
const g = globalThis as unknown as Record<string, unknown>;
let saved: unknown;
beforeAll(() => {
  saved = g.document;
  g.document = { createElement: (t: string) => new FNode(t.toUpperCase()), createElementNS: (_n: string, t: string) => new FNode(t), createTextNode: (t: string) => Object.assign(new FNode('#text', 3), { data: t }) };
});
afterAll(() => { g.document = saved; });

let root: FNode | null = null;
afterEach(() => { if (root) act(() => render(null, root as never)); root = null; vi.clearAllMocks(); });
const front: FixtureFrame = { origin: [.5, -2, .7], x: [1, 0, 0], y: [0, 0, 1], z: [0, -1, 0] };
const fixture: FixtureInstance = { id: 'test', type: 'grille', values: { shape: 'bodyOpening', fitOpening: true }, anchor: { u: .01, v: .3 }, offset: .02, rotation: 12, scale: [1, 1, 1], mirror: false };
function mount(frame = front) {
  designStore.reset({ ...createDefaultDesign(), fixtures: [fixture] });
  buildStore.patch({ car: { fixtureFrames: { test: frame }, body: { layout: mockLayout(), bounds: { min: [-1, -2.3, .1], max: [1, 2.3, 1.6] } } } as unknown as BuiltLite });
  root = new FNode('DIV');
  act(() => render(h(FacePlacementControls, { fixture }), root as never));
  return root;
}
const numeric = (root: FNode, label: string) => root.find((n) => n.attrs['aria-label'] === `${label} numeric`)!;

it('edits Across/Height in metres via a front-face ray and preserves offsets/rotation with undo', async () => {
  const root = mount(), before = designStore.design;
  vi.mocked(service.project).mockResolvedValue({ u: .012, v: .27, position: [.4, -2, .7], normal: [0, -1, 0] });
  expect(numeric(root, 'Across')).toBeTruthy();
  await act(async () => { numeric(root, 'Across').fire('input', {}, { valueAsNumber: .4 }); });
  expect(service.project).toHaveBeenCalledWith([.4, 0, .7], 'front');
  expect(designStore.design.fixtures[0]).toMatchObject({ anchor: { u: .012, v: .27 }, offset: .02, rotation: 12, values: { fitOpening: false } });
  designStore.undo(); expect(designStore.design).toBe(before);
});
it('side Along starts at the front axle, and a missed ray leaves the stored anchor intact', async () => {
  const root = mount({ ...front, origin: [.9, .1, .8], z: [1, 0, 0] }), before = designStore.design;
  vi.mocked(service.project).mockResolvedValue(null);
  await act(async () => { numeric(root, 'Along').fire('input', {}, { valueAsNumber: .6 }); });
  expect(service.project).toHaveBeenCalledWith([0, mockLayout().frontAxleY + .6, .8], 'left');
  expect(designStore.design).toBe(before);
});
it('ignores late replies after another design edit and hides face controls for a roof', async () => {
  const root = mount();
  let resolve!: (value: Awaited<ReturnType<typeof service.project>>) => void;
  vi.mocked(service.project).mockImplementation(() => new Promise((r) => { resolve = r; }));
  numeric(root, 'Height above ground').fire('input', {}, { valueAsNumber: .6 });
  designStore.update((d) => ({ ...d, paint: { ...d.paint, 'paint.color': '#112233' } }));
  const edited = designStore.design;
  await act(async () => resolve({ u: .03, v: .2, position: [.5, -2, .6], normal: [0, -1, 0] }));
  expect(designStore.design).toBe(edited);
  act(() => render(null, root as never));
  const roof = mount({ ...front, z: [0, 0, 1] });
  expect(numeric(roof, 'Across')).toBeUndefined();
});
