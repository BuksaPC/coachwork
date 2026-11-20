import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GroupPreset, ParamDef, ParamValue } from '../src/core/params';
import { defaultsOf, resolveParams } from '../src/core/params';
import { ParamPanel, markLayout, presetChanges, presetMatches } from '../src/ui/components/ParamPanel';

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
  fire(name: string, target: Record<string, unknown> = {}) {
    const ev = { type: name, target: Object.assign(this, target), currentTarget: this, key: '' };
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

const defs: ParamDef[] = [
  { kind: 'number', id: 'cam.lift', label: 'Cam lift', group: 'Cams', min: 0, max: 20, step: 0.1, default: 8, unit: 'mm', displayScale: 1000, softMax: 0.015, auto: true, advanced: true,
    marks: [{ value: 0.008, label: 'Stock' }, { value: 0.009, label: 'Mild' }, { value: 0.014, label: 'Race' }] },
  { kind: 'number', id: 'cam.dur', label: 'Duration', group: 'Cams', min: 180, max: 320, step: 1, default: 240, unit: '°', auto: true, advanced: true },
  { kind: 'number', id: 'cam.plain', label: 'Plain', group: 'Cams', min: 0, max: 10, step: 1, default: 5 },
  { kind: 'choice', id: 'cam.type', label: 'Type', group: 'Cams', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], default: 'a' },
];
// stored in metres here, so give the real range: lift 0..0.02
(defs[0] as { max: number }).max = 0.02; (defs[0] as { step: number }).step = 0.0001; (defs[0] as { default: number }).default = 0.008;
const presets: GroupPreset[] = [
  { group: 'Cams', label: 'Road', values: { 'cam.lift': 0.009, 'cam.dur': 'auto', 'cam.plain': 6, 'cam.nope': 1 } },
  { group: 'Cams', label: 'Race', values: { 'cam.lift': 0.014, 'cam.dur': 280 } },
];

function mount(initial: Record<string, ParamValue>, extra: Record<string, unknown> = {}) {
  const root = new FNode('DIV');
  const state = { values: { ...initial }, changes: [] as [string, ParamValue][], many: [] as Record<string, ParamValue>[] };
  const draw = () => render(h(ParamPanel as never, {
    defs, values: state.values, id: 'p', searchFrom: 99,
    onChange: (id: string, v: ParamValue) => { state.changes.push([id, v]); state.values = { ...state.values, [id]: v }; draw(); },
    onChangeMany: (c: Record<string, ParamValue>) => { state.many.push(c); state.values = { ...state.values, ...c }; draw(); },
    ...extra,
  }), root as never);
  act(() => draw());
  return { root, state, draw };
}
const byText = (root: FNode, text: string) => root.find((n) => String(n.nodeName).toLowerCase() === 'button' && n.textContent.trim() === text)!;
const showAdvanced = (m: ReturnType<typeof mount>) => {
  const box = m.root.find((n) => n.attrs.type === 'checkbox')!;
  box.fire('change', { checked: true });
};

describe('ParamPanel auto numbers, marks and presets', () => {
  it('renders every auto value without crashing and keeps advanced hidden until asked', () => {
    const m = mount({ ...defaultsOf(defs) }, { derived: { 'cam.lift': 0.0095 }, groupPresets: presets });
    expect(m.root.textContent).not.toContain('Cam lift');
    expect(m.root.textContent).toContain('Show advanced inputs (2)');
    showAdvanced(m);
    expect(m.root.textContent).toContain('Cam lift');
    const readout = (label: string) => m.root.find((n) => n.attrs['aria-label'] === `${label} value`)!.attrs.value;
    expect(readout('Cam lift')).toBe('9.5'); // derived 0.0095 m shown in mm
    expect(readout('Duration')).toBe('auto'); // nothing derived
    expect(resolveParams(defs, {})['cam.lift']).toBe('auto');
  });

  it('auto toggle round-trip: manual then back to auto', () => {
    const m = mount({ ...defaultsOf(defs) }, { derived: { 'cam.lift': 0.0095 } });
    showAdvanced(m);
    const chip = () => m.root.find((n) => n.attrs['aria-label'] === 'Cam lift auto')!;
    expect(chip().attrs['aria-pressed']).toBe('true');
    chip().fire('click');
    expect(m.state.values['cam.lift']).toBeCloseTo(0.0095); // switches to manual at the derived value
    expect(chip().attrs['aria-pressed']).toBe('false');
    chip().fire('click');
    expect(m.state.values['cam.lift']).toBe('auto');
    // dragging the slider switches to manual
    const slider = m.root.find((n) => n.attrs.id === 'p-cam.lift')!;
    slider.fire('input', { value: '0.012' });
    expect(m.state.values['cam.lift']).toBeCloseTo(0.012);
    // typing a number (display units) too
    const box = m.root.find((n) => n.attrs['aria-label'] === 'Duration value')!;
    box.fire('input', { value: '260' });
    box.fire('blur', { value: '260' });
    expect(m.state.values['cam.dur']).toBe(260);
    // reset returns auto params to 'auto'
    m.root.find((n) => n.attrs['aria-label'] === 'Reset Duration')!.fire('click');
    expect(m.state.values['cam.dur']).toBe('auto');
  });

  it('clicking a mark sets that value', () => {
    const m = mount({ ...defaultsOf(defs), 'cam.lift': 0.01 });
    showAdvanced(m);
    const mark = m.root.find((n) => n.attrs['data-mark'] === 'Race')!;
    mark.fire('click');
    expect(m.state.values['cam.lift']).toBe(0.014);
    expect(mark.attrs.title).toContain('14.0 mm');
  });

  it('markLayout positions marks and drops labels that would overlap', () => {
    const l = markLayout(defs[0] as never);
    expect(l.map((x) => Math.round(x.pct))).toEqual([40, 45, 70]);
    expect(l.map((x) => x.showLabel)).toEqual([true, false, true]);
  });

  it('a preset applies its known ids as ONE change and highlights when matching', () => {
    const m = mount({ ...defaultsOf(defs), 'cam.dur': 250 }, { groupPresets: presets });
    showAdvanced(m);
    byText(m.root, 'Road').fire('click');
    expect(m.state.many).toHaveLength(1);
    expect(m.state.changes).toHaveLength(0);
    expect(m.state.many[0]).toEqual({ 'cam.lift': 0.009, 'cam.dur': 'auto', 'cam.plain': 6 }); // unknown id dropped
    expect(m.state.values['cam.dur']).toBe('auto');
    expect(byText(m.root, 'Road').attrs['aria-pressed']).toBe('true');
    expect(byText(m.root, 'Race').attrs['aria-pressed']).toBe('false');
    byText(m.root, 'Race').fire('click');
    expect(m.state.values['cam.dur']).toBe(280);
    expect(byText(m.root, 'Road').attrs['aria-pressed']).toBe('false');
  });

  it('presetChanges clamps and presetMatches treats missing values as defaults', () => {
    const p: GroupPreset = { group: 'Cams', label: 'x', values: { 'cam.dur': 9999, 'cam.plain': 'auto' } };
    expect(presetChanges(p, defs)).toEqual({ 'cam.dur': 320 });
    expect(presetMatches({ group: 'Cams', label: 'd', values: { 'cam.dur': 'auto' } }, defs, {})).toBe(true);
    expect(presetMatches(presets[0], defs, { 'cam.lift': 'auto' })).toBe(false);
  });
});
