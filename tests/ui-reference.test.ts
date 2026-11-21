import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildCar, createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import { modFiles } from '../src/export';
import { addReference, calibrateTwoPoints, calibrationTargets, newReference, overBudget, pixelToPlane, removeReference, stripReferences, totalBytes, updateReference, viewOfDirection } from '../src/ui/reference/reference';
import { classifyWarning, engineFitNotice, groupWarnings } from '../src/ui/warnings';
import { SculptTab } from '../src/ui/tabs/SculptTab';
import { WarningsList } from '../src/ui/components/WarningsList';

const nav = vi.hoisted(() => ({ tabs: [] as string[], sections: [] as string[][] }));
vi.mock('../src/ui/state/app', async () => {
  const { DesignStore, Store } = await import('../src/ui/state/store');
  const { createDefaultDesign } = await import('../src/core/pipeline');
  return {
    designStore: new DesignStore(createDefaultDesign()),
    ui: new Store({ brush: { kind: 'grab', radius: 0.3, strength: 0.5, symmetric: true, invert: false }, sculptMode: 'brush', cageSel: [], axis: null }),
    TABS: [{ id: 'engine', label: 'Engine' }, { id: 'wheels', label: 'Wheels' }, { id: 'body', label: 'Body' }, { id: 'summary', label: 'Summary' }],
    setTab: (t: string) => nav.tabs.push(t),
    goToSection: (t: string, id: string) => nav.sections.push([t, id])
  };
});
vi.mock('../src/ui/tabs/SelectMorph', () => ({ SelectMorph: () => h('div', {}) }));
vi.mock('../src/ui/tabs/BodyLines', () => ({ BodyLines: () => h('div', {}) }));
vi.mock('../src/ui/components/ValuesPanel', () => ({ ValuesPanel: () => h('div', {}) }));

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


const labelled = (root: FNode, label: string) => root.find((n) => n.attrs['aria-label'] === label)!;
const img = { width: 1000, height: 400, flipX: false, flipY: false };

describe('reference calibration', () => {
  const layout = { wheelbase: 2.5, trackFront: 1.5, trackRear: 1.5, wheelRadiusFront: 0.3, wheelRadiusRear: 0.3 };

  it('two wheel centres plus the wheelbase give metres per pixel and an offset that puts the axles where they belong', () => {
    const t = calibrationTargets('side', layout);
    const a = { x: 200, y: 300 }, b = { x: 700, y: 300 }; // front wheel on the left
    const c = calibrateTwoPoints(img, a, b, t.a, t.b)!;
    expect(c.scale).toBeCloseTo(2.5 / 500, 9);
    expect(c.flipX).toBe(false);
    const placed = { ...img, ...c };
    expect(pixelToPlane(placed, a).h).toBeCloseTo(-1.25, 9);
    expect(pixelToPlane(placed, b).h).toBeCloseTo(1.25, 9);
    expect(pixelToPlane(placed, a).v).toBeCloseTo(0.3, 9);
    expect(pixelToPlane(placed, b).v).toBeCloseTo(0.3, 9);
  });

  it('flips an image whose car faces right and tolerates tilted wheel clicks', () => {
    const t = calibrationTargets('side', layout);
    const a = { x: 800, y: 290 }, b = { x: 300, y: 310 }; // front wheel on the right
    const c = calibrateTwoPoints(img, a, b, t.a, t.b)!;
    expect(c.flipX).toBe(true);
    const placed = { ...img, ...c };
    expect(pixelToPlane(placed, a).h).toBeCloseTo(-1.25, 6);
    expect(pixelToPlane(placed, b).h).toBeCloseTo(1.25, 6);
    expect(pixelToPlane(placed, a).v).toBeCloseTo(0.3, 6);
  });

  it('uses a typed length, and rejects identical points', () => {
    const t = calibrationTargets('side', layout, 2.7);
    expect(calibrateTwoPoints(img, { x: 100, y: 100 }, { x: 100, y: 100 }, t.a, t.b)).toBeNull();
    const c = calibrateTwoPoints(img, { x: 100, y: 100 }, { x: 600, y: 100 }, t.a, t.b)!;
    expect(c.scale).toBeCloseTo(2.7 / 500, 9);
  });

  it('knows which axis the camera looks along', () => {
    expect(viewOfDirection([1, 0, 0.12])).toBe('side');
    expect(viewOfDirection([0, -1, 0.14])).toBe('front');
    expect(viewOfDirection([0, 1, 0.14])).toBe('rear');
    expect(viewOfDirection([0, -0.02, 1])).toBe('top');
    expect(viewOfDirection([0.72, -0.85, 0.42])).toBeNull();
  });
});

describe('reference persistence', () => {
  const data = 'data:image/png;base64,iVBORw0KGgo=';
  const base = createDefaultDesign();
  const withRef = addReference(base, newReference({ name: 'golf-side.png', dataUrl: data, width: 800, height: 300, view: 'side' }, 'ref_1'));

  it('round-trips through JSON and normalizeDesign, and old designs without references still load', () => {
    const edited = updateReference(withRef, 'ref_1', { opacity: 0.8, flipX: true, offset: [0.1, 0.7], visible: false });
    const back = normalizeDesign(JSON.parse(JSON.stringify(edited)));
    expect(back.references).toEqual(edited.references);
    expect(normalizeDesign(JSON.parse(JSON.stringify(base))).references).toBeUndefined();
    expect(removeReference(edited, 'ref_1').references).toBeUndefined();
  });

  it('drops malformed entries and warns above 4 MB', () => {
    const d = normalizeDesign({ ...JSON.parse(JSON.stringify(withRef)), references: [{ dataUrl: 'http://x/y.png' }, { ...withRef.references![0], opacity: 9, view: 'bogus' }] });
    expect(d.references).toHaveLength(1);
    expect(d.references![0].opacity).toBe(1);
    expect(d.references![0].view).toBe('side');
    const big = { ...withRef.references![0], dataUrl: 'data:image/png;base64,' + 'A'.repeat(4.2 * 1024 * 1024) };
    expect(overBudget([big])).toBe(true);
    expect(overBudget(withRef.references)).toBe(false);
    expect(totalBytes(withRef.references)).toBe(data.length);
  });

  it('is never part of the build or the BeamNG export', () => {
    const marker = 'MARKER_' + 'Z'.repeat(40);
    const d = addReference(base, newReference({ name: 'x.png', dataUrl: 'data:image/png;base64,' + marker, width: 10, height: 10, view: 'top' }, 'r'));
    expect(stripReferences(d).references).toBeUndefined();
    const a = buildCar(stripReferences(d)), b = buildCar(base);
    expect(a.vehicle.massKg).toBe(b.vehicle.massKg);
    for (const [name, content] of Object.entries(modFiles(buildCar(d)))) {
      const text = typeof content === 'string' ? content : new TextDecoder('latin1').decode(content);
      expect(text.includes(marker), name).toBe(false);
    }
  });
});

describe('sculpt tab: modes are separate from brush types', () => {
  it('shows brush types, under their own heading, only in Brush mode', async () => {
    const { ui } = await import('../src/ui/state/app');
    const root = new FNode('DIV');
    const draw = () => act(() => render(h(SculptTab, {}), root as never));
    draw();
    const modes = labelled(root, 'Sculpt mode');
    expect(modes.attrs.class).toContain('mode-seg');
    expect(modes.all().filter((n) => n.attrs.role === 'radio').map((n) => n.textContent)).toEqual(['Brush', 'Cage points', 'Pillars', 'Select & Morph', 'Lines']);
    const brushes = labelled(root, 'Brush');
    expect(brushes.all().filter((n) => n.attrs.role === 'radio').map((n) => n.textContent)).toEqual(['Grab', 'Smooth', 'Inflate', 'Flatten', 'Crease', 'Pinch']);
    expect(root.find((n) => n.attrs['data-testid'] === 'brush-types')!.find((n) => n.textContent === 'Brush type')).toBeTruthy();
    expect(modes.attrs.class).not.toContain('brushes');
    for (const m of ['cage', 'pillars', 'morph', 'lines'] as const) {
      (ui as { patch(p: object): void }).patch({ sculptMode: m });
      draw();
      expect(root.find((n) => n.attrs['data-testid'] === 'brush-types'), m).toBeUndefined();
      expect(labelled(root, 'Brush')).toBeUndefined();
    }
  });
});

const W = [
  'Engine "V8" doesn\'t fit: 1 cm taller than the hood allows (raise the hood or nose, add a hood bulge, or fit a hood scoop).',
  'Front wheels rub the arch',
  'Cabin does not fit in the body length',
  'Suspension: spring rate is very low',
  'Something unclassified'
];

describe('warning list', () => {
  it('groups warnings by area with the tab that fixes them', () => {
    expect(classifyWarning(W[0])).toEqual({ area: 'Engine', tab: 'engine' });
    const g = groupWarnings([...W, W[1]]);
    expect(g.map((x) => [x.area, x.tab])).toEqual([['Engine', 'engine'], ['Wheels & tyres', 'wheels'], ['Chassis', 'chassis'], ['Body', 'body'], ['Other', 'summary']]);
    expect(g.find((x) => x.tab === 'wheels')!.items).toEqual([W[1]]); // duplicates collapse
  });

  it('summarises the active engine not fitting', () => {
    expect(engineFitNotice(W, 'V8')!.short).toBe("Engine doesn't fit: 1 cm too tall - fix");
    expect(engineFitNotice(W, 'Other engine')).toBeNull();
    expect(engineFitNotice(['Engine "A" doesn\'t fit: 3 cm too long for the nose (lengthen); 2 cm too wide, it hits.'], 'A')!.short).toBe("Engine doesn't fit: 3 cm too long, 2 cm too wide - fix");
  });

  it('renders groups with links to their tabs', () => {
    const root = new FNode('DIV');
    act(() => render(h(WarningsList, { warnings: W }), root as never));
    const groups = root.all().filter((n) => String(n.attrs['data-testid'] ?? '').startsWith('warn-group-'));
    expect(groups.map((n) => n.attrs['data-testid'])).toEqual(['warn-group-engine', 'warn-group-wheels', 'warn-group-chassis', 'warn-group-body', 'warn-group-summary']);
    const open = groups[1].find((n) => n.nodeName.toLowerCase() === 'button')!;
    expect(open.textContent).toBe('Open Wheels tab');
    open.fire('click');
    expect(nav.tabs).toEqual(['wheels']);
    groups[0].find((n) => n.attrs.class === 'link')!.fire('click');
    expect(nav.sections).toEqual([['engine', 'engine-installation']]);
  });
});
