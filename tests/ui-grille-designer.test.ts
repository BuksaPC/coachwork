import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { defaultsOf } from '../src/core/params';
import type { FixtureInstance } from '../src/core/design';
import { createDefaultDesign } from '../src/core/pipeline';
import { DEFAULT_GRILLE_POINTS, GRILLE_PATTERNS, GRILLE_SHAPES, grilleParams } from '../src/parts/grille';
import { designStore } from '../src/ui/state/app';
import { GrilleDesigner, grilleEditorPoints, insertGrillePoint } from '../src/ui/components/GrilleDesigner';

vi.mock('../src/ui/state/app', async () => {
  const { DesignStore } = await import('../src/ui/state/store');
  const { createDefaultDesign } = await import('../src/core/pipeline');
  return { designStore: new DesignStore(createDefaultDesign()) };
});
vi.mock('../src/ui/components/ValuesPanel', () => ({
  ValuesPanel: ({ defs }: { defs: { id: string }[] }) => h('div', { 'data-testid': 'filtered-params', 'data-defs': defs.map((d) => d.id).join(',') })
}));

/* Minimal DOM, just enough for preact: no extra dependencies. */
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

function mount(values: FixtureInstance['values'] = {}) {
  const root = new FNode('DIV');
  const defs = grilleParams();
  const fixture: FixtureInstance = { id: 'grille-ui-test', type: 'grille', values: { ...defaultsOf(defs), ...values }, anchor: { u: 0.01, v: 0.08 }, offset: 0, rotation: 0, scale: [1, 1, 1], mirror: false };
  designStore.reset({ ...createDefaultDesign(), fixtures: [fixture] });
  const draw = () => act(() => render(h(GrilleDesigner, { fixture: designStore.design.fixtures[0], defs }), root as never));
  draw();
  return { root, draw, fixture };
}

const labelled = (root: FNode, label: string) => root.find((n) => n.attrs['aria-label'] === label)!;
const button = (root: FNode, text: string) => root.find((n) => n.nodeName.toLowerCase() === 'button' && n.textContent === text)!;

describe('grille designer UI', () => {
  it('renders all outline and pattern preview tiles and preserves classic mesh selection', () => {
    const { root, draw } = mount();
    expect(root.all().filter((n) => n.attrs['data-grille-shape'])).toHaveLength(GRILLE_SHAPES.length);
    expect(root.all().filter((n) => n.attrs['data-grille-pattern'])).toHaveLength(GRILLE_PATTERNS.length);
    expect(root.find((n) => n.attrs['data-grille-pattern'] === 'diamond')!.attrs['aria-checked']).toBe('true');
    root.find((n) => n.attrs['data-grille-shape'] === 'shield')!.fire('click');
    expect(designStore.design.fixtures[0].values.shape).toBe('shield');
    draw();
    expect(root.find((n) => n.attrs['data-grille-shape'] === 'shield')!.attrs['aria-checked']).toBe('true');
    const remaining = root.find((n) => n.attrs['data-testid'] === 'filtered-params')!.attrs['data-defs'].split(',');
    expect(remaining).not.toContain('shape');
    expect(remaining).not.toContain('style');
    expect(remaining).toContain('frameStyle');
    expect(remaining).toContain('material');
    designStore.undo();
    expect(designStore.design.fixtures[0].values.shape).toBe('rect');
  });

  it('adds/removes polygon points and edits numeric normalized coordinates', () => {
    const { root, draw } = mount({ shape: 'freeform', freeformPoints: '[[-1,-1],[1,-1],[1,1],[-1,1]]' });
    button(root, 'Add point on edge').fire('click');
    draw();
    let pts = grilleEditorPoints(designStore.design.fixtures[0].values.freeformPoints);
    expect(pts).toHaveLength(5);
    expect(pts[1]).toEqual([0, -1]);
    labelled(root, 'Polygon point Y').value = '-0.8';
    labelled(root, 'Polygon point Y').fire('change');
    draw();
    pts = grilleEditorPoints(designStore.design.fixtures[0].values.freeformPoints);
    expect(pts[1][1]).toBe(-0.8);
    button(root, 'Remove point').fire('click');
    draw();
    expect(grilleEditorPoints(designStore.design.fixtures[0].values.freeformPoints)).toHaveLength(4);
    button(root, 'Reset polygon').fire('click');
    expect(designStore.design.fixtures[0].values.freeformPoints).toBe(DEFAULT_GRILLE_POINTS);
  });

  it('commits one undoable polygon edit at drag release, and cancels unfinished drags', () => {
    const { root, fixture } = mount({ shape: 'freeform', freeformPoints: DEFAULT_GRILLE_POINTS });
    const svg = labelled(root, 'Grille polygon editor');
    labelled(root, 'Select polygon point 1').fire('pointerdown', { pointerId: 5, button: 0 });
    svg.fire('pointermove', { pointerId: 5, clientX: 40, clientY: 190 });
    svg.fire('pointermove', { pointerId: 5, clientX: 45, clientY: 180 });
    expect(designStore.design.fixtures[0]).toBe(fixture);
    svg.fire('pointerup', { pointerId: 5 });
    expect(grilleEditorPoints(designStore.design.fixtures[0].values.freeformPoints)[0]).toEqual([-0.75, -0.6]);
    designStore.undo();
    expect(designStore.design.fixtures[0]).toBe(fixture);
    labelled(root, 'Select polygon point 1').fire('pointerdown', { pointerId: 6, button: 0 });
    svg.fire('pointermove', { pointerId: 6, clientX: 50, clientY: 180 });
    svg.fire('pointercancel', { pointerId: 6 });
    expect(designStore.design.fixtures[0]).toBe(fixture);
  });

  it('rejects crossing/degenerate edits and stale drags without adding undo entries', () => {
    const { root, fixture } = mount({ shape: 'freeform', freeformPoints: '[[-1,-1],[1,-1],[1,1],[-1,1]]' });
    root.find((n) => n.attrs['data-grille-shape'] === 'freeform')!.fire('click');
    expect(designStore.state.get().canUndo).toBe(false);
    labelled(root, 'Polygon point X').value = '1';
    labelled(root, 'Polygon point X').fire('change');
    expect(designStore.design.fixtures[0]).toBe(fixture);
    expect(root.find((n) => n.attrs.role === 'alert')!.textContent).toContain('distinct points');
    const svg = labelled(root, 'Grille polygon editor');
    labelled(root, 'Select polygon point 1').fire('pointerdown', { pointerId: 7, button: 0 });
    svg.fire('pointermove', { pointerId: 7, clientX: 45, clientY: 180 });
    const replacement = { ...fixture, values: { ...fixture.values, width: 1.2 } };
    designStore.reset({ ...designStore.design, fixtures: [replacement] });
    svg.fire('pointerup', { pointerId: 7 });
    expect(designStore.design.fixtures[0]).toBe(replacement);
    expect(designStore.state.get().canUndo).toBe(false);
  });

  it('uses generator validation for malformed and self-intersecting saved outlines', () => {
    const fallback = grilleEditorPoints(DEFAULT_GRILLE_POINTS);
    expect(grilleEditorPoints('bad')).toEqual(fallback);
    expect(grilleEditorPoints('[[0,0],[1,1],[0,1],[1,0]]')).toEqual(fallback);
    expect(insertGrillePoint([[-1, -1], [1, -1], [0, 1]], 0)).toEqual([[-1, -1], [0, -1], [1, -1], [0, 1]]);
    expect(insertGrillePoint(Array.from({ length: 32 }, () => [0, 0]), 0)).toHaveLength(32);
  });
});
