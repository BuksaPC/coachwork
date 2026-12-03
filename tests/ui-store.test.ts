import { describe, expect, it } from 'vitest';
import { createDefaultDesign } from '../src/core/pipeline';
import { DesignStore, Store } from '../src/ui/state/store';
import { addFixture, addHole, duplicateFixture, duplicateHole, newCar, removeFixture, removeHole, setPanelRemoved, validVehicleId, withHole, withValue } from '../src/ui/state/design-ops';
import { setTab, ui } from '../src/ui/state/app';

function setup() {
  let t = 1000;
  const store = new DesignStore(createDefaultDesign(), () => t);
  return { store, tick: (ms: number) => (t += ms) };
}
const wb = (d: ReturnType<typeof createDefaultDesign>, v: number) => withValue(d, { kind: 'body' }, 'size.wheelbase', v);

describe('DesignStore history', () => {
  it('undoes and redoes discrete commits', () => {
    const { store } = setup();
    const d0 = store.design;
    store.commit(wb(store.design, 2.7));
    store.commit(wb(store.design, 2.8));
    expect(store.state.get().canUndo).toBe(true);
    store.undo();
    expect(store.design.body.values['size.wheelbase']).toBe(2.7);
    store.undo();
    expect(store.design).toBe(d0);
    expect(store.state.get().canUndo).toBe(false);
    store.redo();
    expect(store.design.body.values['size.wheelbase']).toBe(2.7);
    expect(store.state.get().canRedo).toBe(true);
  });

  it('coalesces keyed commits within the window into one step', () => {
    const { store, tick } = setup();
    const d0 = store.design;
    for (let i = 0; i < 20; i++) {
      tick(30);
      store.commit(wb(store.design, 2.5 + i * 0.01), 'param:body:size.wheelbase');
    }
    expect(store.design.body.values['size.wheelbase']).toBeCloseTo(2.69);
    store.undo();
    expect(store.design).toBe(d0);
    expect(store.state.get().canUndo).toBe(false);
  });

  it('starts a new step after the window, a different key or endCoalesce', () => {
    const { store, tick } = setup();
    store.commit(wb(store.design, 2.6), 'k');
    tick(5000);
    store.commit(wb(store.design, 2.7), 'k');
    store.commit(wb(store.design, 2.8), 'other');
    store.commit(wb(store.design, 2.9), 'other');
    store.endCoalesce();
    store.commit(wb(store.design, 3.0), 'other');
    let steps = 0;
    while (store.state.get().canUndo) {
      store.undo();
      steps++;
    }
    expect(steps).toBe(4);
  });

  it('a sculpt stroke stays one undo step however slowly its samples arrive', () => {
    const { store, tick } = setup();
    const d0 = store.design;
    for (const w of [2.6, 2.7, 2.8]) { tick(4000); store.commit(wb(store.design, w), 'sculpt:7:123'); }
    store.endCoalesce();
    store.commit(wb(store.design, 2.85), 'sculpt:7:123'); // the last in-flight sample lands after the release
    store.commit(wb(store.design, 2.9), 'sculpt:8:456');
    store.undo(); expect(store.design.body.values['size.wheelbase']).toBeCloseTo(2.85);
    store.undo(); expect(store.design).toBe(d0);
    expect(store.state.get().canUndo).toBe(false);
  });

  it('a blueprint drag or focused numeric edit is one undo step until release / blur', () => {
    const { store, tick } = setup();
    const d0 = store.design;
    for (const w of [2.6, 2.7, 2.8]) { tick(4000); store.commit(wb(store.design, w), 'bp:field:top:2:h'); }
    store.endCoalesce();
    store.commit(wb(store.design, 2.9));
    store.undo(); expect(store.design.body.values['size.wheelbase']).toBeCloseTo(2.8);
    store.undo(); expect(store.design).toBe(d0);
    expect(store.state.get().canUndo).toBe(false);
  });

  it('clears redo on a new change and tracks dirty against the saved design', () => {
    const { store } = setup();
    store.commit(wb(store.design, 2.7));
    expect(store.state.get().dirty).toBe(true);
    store.undo();
    expect(store.state.get().dirty).toBe(false);
    store.redo();
    store.markSaved();
    expect(store.state.get().dirty).toBe(false);
    store.undo();
    store.commit(wb(store.design, 2.9));
    expect(store.state.get().canRedo).toBe(false);
  });

  it('ignores no-op commits and bumps rev on every change', () => {
    const { store } = setup();
    const rev = store.state.get().rev;
    store.commit(store.design);
    expect(store.state.get().rev).toBe(rev);
    store.commit(wb(store.design, 2.7));
    expect(store.state.get().rev).toBe(rev + 1);
  });
});

describe('loading designs', () => {
  it('normalizes loaded designs and resets history', () => {
    const { store } = setup();
    store.commit(wb(store.design, 2.7));
    const raw = JSON.parse(JSON.stringify(createDefaultDesign()));
    raw.body.values['size.wheelbase'] = 99; // above the hard limit
    delete raw.wheels;
    raw.meta.vehicleId = 'My Car!';
    store.load(raw);
    expect(store.design.body.values['size.wheelbase']).toBeLessThanOrEqual(4.5);
    expect(validVehicleId(store.design.meta.vehicleId)).toBe(true);
    expect(store.state.get().canUndo).toBe(false);
    expect(store.state.get().dirty).toBe(false);
  });

  it('rejects invalid files and leaves the design alone', () => {
    const { store } = setup();
    const d = store.design;
    expect(() => store.load({ nope: true })).toThrow(/Not a Coachwork/);
    expect(store.design).toBe(d);
  });
});

describe('design ops', () => {
  it('adds, duplicates and removes fixtures immutably', () => {
    const d = { ...createDefaultDesign(), fixtures: [] };
    const type = { id: 'mirror', paramDefs: [], defaultAnchor: { u: 0.3, v: 0.2 }, mirrorable: true };
    const a = addFixture(d, type);
    expect(d.fixtures).toHaveLength(0);
    expect(a.design.fixtures[0]).toMatchObject({ type: 'mirror', mirror: true, anchor: { u: 0.3, v: 0.2 } });
    const b = duplicateFixture(a.design, a.id);
    expect(b.design.fixtures).toHaveLength(2);
    expect(new Set(b.design.fixtures.map((f) => f.id)).size).toBe(2);
    expect(removeFixture(b.design, a.id).fixtures).toHaveLength(1);
  });

  it('creates new cars from a body template', () => {
    const c = newCar('coupe');
    expect(c.body.template).toBe('coupe');
    expect(c.meta.name).toMatch(/Untitled/);
  });

  it('validates vehicle ids', () => {
    expect(validVehicleId('cw_untitled')).toBe(true);
    expect(validVehicleId('1abc')).toBe(false);
    expect(validVehicleId('ab')).toBe(false);
  });

  it('removes/restores panels and edits holes immutably', () => {
    const d = createDefaultDesign();
    const removed = setPanelRemoved(d, 'hood', true);
    expect(removed.body.removedPanels).toEqual(['hood']);
    expect(setPanelRemoved(removed, 'hood', true).body.removedPanels).toEqual(['hood']);
    expect(setPanelRemoved(removed, 'hood', false).body.removedPanels).toEqual([]);

    const a = addHole(d, 'slot', { u: 0.2, v: 0.3 });
    expect(d.body.holes).toHaveLength(0);
    expect(a.design.body.holes[0]).toMatchObject({ shape: 'slot', center: { u: 0.2, v: 0.3 } });
    const edited = withHole(a.design, a.id, { mirror: true, rotation: 20 });
    expect(edited.body.holes[0]).toMatchObject({ mirror: true, rotation: 20 });
    const copy = duplicateHole(edited, a.id);
    expect(copy.design.body.holes).toHaveLength(2);
    expect(removeHole(copy.design, a.id).body.holes).toHaveLength(1);
  });
});

describe('Store', () => {
  it('notifies subscribers only on change', () => {
    const s = new Store(1);
    let n = 0;
    const off = s.subscribe(() => n++);
    s.set(1);
    s.set((x) => x + 1);
    off();
    s.set(5);
    expect(n).toBe(1);
  });
});

describe('tab tool cleanup', () => {
  it('ends transient placement, drawing, hover and axis modes on a tab switch', () => {
    ui.patch({ tab: 'sculpt', placeMode: true, holePlace: 'circle', hoverFixture: 'fixture_1', axis: 'x', referenceAdjust: 'ref_1', lineEdit: { id: 'line_1', drawing: true } });
    setTab('body');
    expect(ui.get()).toMatchObject({ tab: 'body', placeMode: false, holePlace: null, hoverFixture: null, axis: null, referenceAdjust: null, lineEdit: { id: 'line_1', drawing: false } });
  });
});
