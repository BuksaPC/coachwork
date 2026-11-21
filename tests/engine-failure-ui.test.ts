import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EngineFailure } from '../src/ui/components/EngineFailure';
import { EngineChart } from '../src/ui/components/charts';
import { simulateEngine } from '../src/engine';
import type { Values } from '../src/core/design';

// Same small DOM surface as ui-param-panel.test.ts: no browser / server required.
class Node {
  nodeType = 1; childNodes: Node[] = []; parentNode: Node | null = null; attrs: Record<string, string> = {};
  style: Record<string, unknown> = { setProperty() {}, removeProperty() {} }; data = '';
  listeners: Record<string, ((this: Node, e: unknown) => void)[]> = {};
  [key: string]: unknown;
  constructor(public nodeName: string, type = 1) { this.nodeType = type; this.localName = nodeName.toLowerCase(); }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling(): Node | null { const p = this.parentNode; return p ? p.childNodes[p.childNodes.indexOf(this) + 1] ?? null : null; }
  get textContent(): string { return this.nodeType === 3 ? this.data : this.childNodes.map(c => c.textContent).join(''); }
  appendChild(c: Node) { return this.insertBefore(c, null); }
  insertBefore(c: Node, ref: Node | null) {
    c.parentNode?.removeChild(c); const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(c); else this.childNodes.splice(i, 0, c);
    c.parentNode = this; return c;
  }
  removeChild(c: Node) { this.childNodes.splice(this.childNodes.indexOf(c), 1); c.parentNode = null; return c; }
  setAttribute(k: string, v: unknown) { this.attrs[k] = String(v); }
  removeAttribute(k: string) { delete this.attrs[k]; }
  addEventListener(k: string, f: (this: Node, e: unknown) => void) { (this.listeners[k] ??= []).push(f); }
  removeEventListener(k: string, f: (this: Node, e: unknown) => void) { this.listeners[k] = (this.listeners[k] ?? []).filter(x => x !== f); }
  all(): Node[] { return this.childNodes.flatMap(c => [c, ...c.all()]); }
  testId(id: string) { return this.all().find(n => n.attrs['data-testid'] === id); }
  click() { act(() => { for (const [k, fs] of Object.entries(this.listeners)) if (k.toLowerCase() === 'click') for (const f of fs) f.call(this, { type: k, currentTarget: this, target: this }); }); }
}
const global = globalThis as unknown as Record<string, unknown>;
let saved: unknown;
beforeAll(() => {
  saved = global.document;
  global.document = { createElement: (t: string) => new Node(t), createElementNS: (_ns: string, t: string) => new Node(t),
    createTextNode: (s: string) => Object.assign(new Node('#text', 3), { data: s }) };
});
afterAll(() => { global.document = saved; });

describe('engine failure editor components', () => {
  it('shows status, grouped repair instructions and a repeatable destruction result; edits clear the result', () => {
    const root = new Node('div');
    const values: Values = { 'ind.aspiration': 'turbo', 'ind.boost': 3, 'ind.turboSize': .08, 'bottom.pistons': 'cast' };
    const draw = (v: Values) => act(() => render(h(EngineFailure, { analysis: simulateEngine(v).failure!, values: v }), root as unknown as Element));
    draw(values);
    expect(root.textContent).toContain('Will fail');
    expect(root.textContent).toContain('Fix before running');
    expect(root.textContent).toContain('Rod / piston failure');
    expect(root.textContent).toContain('100% throttle');
    expect(root.textContent).toContain('All failure margins');
    root.testId('dyno-destruction')!.click();
    expect(root.testId('destruction-result')!.textContent).toContain('First:');
    expect(root.testId('destruction-result')!.textContent).toContain('No design changes');
    draw(values); // unrelated completed car build can refresh analysis without changing the tune
    expect(root.testId('destruction-result')).toBeDefined();
    draw({});
    expect(root.textContent).toContain('No destructive limits');
    expect(root.testId('destruction-result')).toBeUndefined();
    act(() => render(null, root as unknown as Element));
  });
  it('marks the destructive region accessibly on the dyno and leaves healthy charts unmarked', () => {
    const root = new Node('div');
    const spec = simulateEngine({ 'misc.cooling': 0 });
    act(() => render(h(EngineChart, { spec, unit: 'kW' }), root as unknown as Element));
    expect(root.testId('engine-failure-zone')).toBeDefined();
    expect(root.testId('engine-chart')!.attrs['aria-label']).toContain('Failure zone from');
    expect(root.textContent).toContain('Overheating');
    act(() => render(h(EngineChart, { spec: simulateEngine({}), unit: 'hp' }), root as unknown as Element));
    expect(root.testId('engine-failure-zone')).toBeUndefined();
    act(() => render(null, root as unknown as Element));
  });
});
