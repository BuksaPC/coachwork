import { useEffect, useRef, useState } from 'preact/hooks';
import type { BrushStroke } from '../../body';
import type { Vec3 } from '../../core/mesh';
import { builder, buildStore, designStore, notify, projectPoint, requestView, service, ui } from '../state/app';
import { addHole, withFixture, withHole } from '../state/design-ops';
import { useStore } from '../state/store';
import { SceneController, type ViewOptions } from './scene';

const VIEWS = [
  ['front34', '3/4'],
  ['side', 'Side'],
  ['front', 'Front'],
  ['rear', 'Rear'],
  ['top', 'Top']
] as const;

export function Viewport() {
  const host = useRef<HTMLDivElement>(null);
  const sc = useRef<SceneController | null>(null);
  const [glError, setGlError] = useState<string | null>(null);
  const car = useStore(buildStore, (s) => s.car);
  const st = useStore(ui);

  useEffect(() => {
    if (!host.current) return;
    let scene: SceneController;
    try {
      scene = new SceneController(host.current);
    } catch (e) {
      setGlError(e instanceof Error ? e.message : 'WebGL is not available');
      return;
    }
    sc.current = scene;
    const cleanup = attachInteractions(scene);
    const cur = buildStore.get().car;
    if (cur) scene.setCar(cur);
    return () => {
      cleanup();
      scene.dispose();
      sc.current = null;
    };
  }, []);

  useEffect(() => {
    if (car) sc.current?.setCar(car);
  }, [car]);

  useEffect(() => {
    const s = sc.current;
    if (!s) return;
    const design = designStore.design;
    const sel = st.selection;
    const opts: ViewOptions = {
      wireframe: st.wireframe,
      cage: st.cage,
      xray: st.xray,
      wheels: st.wheels,
      grid: st.grid,
      engineView: st.engineView && st.tab === 'engine',
      highlightParts: sel?.kind === 'panel' ? [sel.id] : [],
      highlightNames: [...(sel?.kind === 'fixture' ? [sel.id] : []), ...(st.hoverFixture ? [st.hoverFixture] : [])],
      cageEdit: st.tab === 'sculpt' && st.sculptMode === 'cage',
      cageSelection: st.cageSel,
      pillarEdit: st.tab === 'sculpt' && st.sculptMode === 'pillars',
      holesEdit: st.tab === 'panels',
      selectedHole: sel?.kind === 'hole' ? sel.id : null
    };
    void design;
    s.setOptions(opts);
  }, [st.wireframe, st.cage, st.xray, st.wheels, st.grid, st.engineView, st.tab, st.selection, st.hoverFixture, st.sculptMode, st.cageSel, car]);

  useEffect(() => {
    const s = sc.current;
    if (!s) return;
    let live = true;
    if (st.tab === 'sculpt' && st.sculptMode === 'pillars' && car) {
      const ds = designStore.state.get();
      service.pillarHandles(ds.design, ds.rev).then((h) => live && s.setPillarHandles(h)).catch(() => live && s.setPillarHandles([]));
    } else s.setPillarHandles([]);
    return () => { live = false; };
  }, [st.tab, st.sculptMode, car]);

  useEffect(() => {
    const s = sc.current;
    if (!s) return;
    let live = true;
    const ds = designStore.state.get();
    if (st.tab !== 'panels' || !car) s.setHoleOutlines([]);
    else Promise.all(ds.design.body.holes.map(async (h) => ({ id: h.id, paths: await service.holeOutline(ds.design, ds.rev, h) }))).then((x) => live && s.setHoleOutlines(x)).catch(() => live && s.setHoleOutlines([]));
    return () => { live = false; };
  }, [st.tab, st.selection, car, designStore.design.body.holes]);

  useEffect(() => {
    sc.current?.setSculptNavigation(st.tab === 'sculpt');
  }, [st.tab]);

  useEffect(() => {
    if (st.viewRequest) sc.current?.setView(st.viewRequest.preset);
  }, [st.viewRequest]);

  return (
    <div class="viewport" data-testid="viewport">
      <div class="gl-host" ref={host} />
      {glError && <div class="gl-error">3D view unavailable: {glError}</div>}
      <div class="vp-bar vp-views" role="toolbar" aria-label="Camera views">
        {VIEWS.map(([id, label]) => (
          <button key={id} onClick={() => requestView(id)}>
            {label}
          </button>
        ))}
      </div>
      <div class="vp-bar vp-toggles" role="toolbar" aria-label="Display options">
        <Toggle k="wireframe" label="Wire" />
        <Toggle k="cage" label="Cage" />
        <Toggle k="xray" label="X-ray" />
        <Toggle k="wheels" label="Wheels" />
        <Toggle k="grid" label="Grid" />
      </div>
      {st.tab === 'sculpt' && st.sculptMode === 'brush' && <div class="vp-hint">Drag on the body to sculpt (Alt inverts). Orbit with the right mouse button, or drag empty space.</div>}
      {st.tab === 'sculpt' && st.sculptMode === 'cage' && (
        <div class="vp-hint">Click or shift-click points, drag a box on empty space to select. Drag a point to move it in the view plane; press X, Y or Z to lock an axis{st.axis ? ` (locked: ${st.axis.toUpperCase()})` : ''}. Right-drag orbits.</div>
      )}
      {st.tab === 'sculpt' && st.sculptMode === 'pillars' && <div class="vp-hint">Drag a pillar handle in the view plane; press X, Y or Z to lock an axis{st.axis ? ` (locked: ${st.axis.toUpperCase()})` : ''}. Right-drag orbits.</div>}
      {st.tab === 'fixtures' && st.placeMode && <div class="vp-hint">Place mode: click or drag on the body to move the selected fixture.</div>}
      {st.tab === 'panels' && st.holePlace && <div class="vp-hint">Click the body to place a {st.holePlace} hole.</div>}
      {st.tab === 'panels' && st.selection?.kind === 'hole' && !st.holePlace && <div class="vp-hint">Drag the highlighted hole outline to move it.</div>}
    </div>
  );
}

function Toggle({ k, label }: { k: 'wireframe' | 'cage' | 'xray' | 'wheels' | 'grid'; label: string }) {
  const on = useStore(ui, (s) => s[k]);
  return (
    <button class={on ? 'on' : ''} aria-pressed={on} onClick={() => ui.patch({ [k]: !on })}>
      {label}
    </button>
  );
}

function attachInteractions(scene: SceneController): () => void {
  const el = scene.renderer.domElement;
  type Mode = 'select' | 'brush' | 'place' | 'cage-drag' | 'cage-box' | 'pillar-drag' | 'hole-drag' | 'hole-place';
  let down: { x: number; y: number; mode: Mode; shift: boolean } | null = null;
  let moved = false;
  let last = { x: 0, y: 0 };
  let lastSample = { x: 0, y: 0 };
  let queue: { x: number; y: number }[] = [];
  let strokeId = 0;
  let stroke: { key: string; start: { point: Vec3; normal: Vec3 }; inflight: boolean; begun: boolean } | null = null;
  let cageDrag: { key: string; start: Vec3; indices: number[]; inflight: boolean; begun: boolean } | null = null;
  let pillarDrag: { key: string; start: Vec3; id: string; inflight: boolean; begun: boolean } | null = null;
  let holeDrag: { key: string; start: Vec3; id: string; inflight: boolean } | null = null;
  let strokeBase: ReturnType<typeof designStore.state.get>['design'] | null = null;
  let placeBusy = false;
  let lastAlt = false;
  const rubber = document.createElement('div');
  rubber.className = 'rubber';
  rubber.hidden = true;
  el.parentElement?.appendChild(rubber);

  const commitLayer = (key: string) => (layer: import('../../core/design').SculptLayer) =>
    layer !== designStore.design.body.sculpt &&
    designStore.update((d) => ({ ...d, body: { ...d.body, sculpt: layer } }), key);

  function runBrush() {
    if (!stroke || stroke.inflight || !down) return;
    const b = ui.get().brush;
    let point: Vec3,
      normal: Vec3,
      delta: Vec3 = [0, 0, 0];
    if (b.kind === 'grab') {
      // drag in the camera's view plane at the depth of the grabbed point
      const p = scene.dragPoint(last.x, last.y, stroke.start.point);
      if (!p) return;
      point = stroke.start.point;
      normal = stroke.start.normal;
      delta = [p[0] - point[0], p[1] - point[1], p[2] - point[2]];
    } else {
      if (builder.busy()) return;
      const q = queue.shift();
      if (!q) return;
      const hit = scene.pickShell(q.x, q.y);
      if (!hit) return;
      point = hit.point;
      normal = hit.normal;
    }
    const req: BrushStroke = { kind: b.kind, point, normal, delta, radius: b.radius, strength: b.strength, symmetric: b.symmetric, invert: lastAlt ? !b.invert : b.invert };
    stroke.inflight = true;
    const begin = !stroke.begun;
    stroke.begun = true;
    const ds = designStore.state.get();
    if (!strokeBase) strokeBase = ds.design;
    const key = stroke.key;
    service
      .brush(b.kind === 'grab' ? strokeBase : ds.design, ds.rev, req, begin, b.kind === 'grab')
      .then(commitLayer(key))
      .catch((e) => notify(`Sculpt failed: ${e instanceof Error ? e.message : e}`, 'error'))
      .finally(() => {
        if (stroke) stroke.inflight = false;
      });
  }

  function runCage() {
    if (!cageDrag || cageDrag.inflight || !down) return;
    const p = scene.dragPoint(last.x, last.y, cageDrag.start);
    if (!p) return;
    let d: Vec3 = [p[0] - cageDrag.start[0], p[1] - cageDrag.start[1], p[2] - cageDrag.start[2]];
    const axis = ui.get().axis;
    if (axis) {
      const k = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
      const v = d[k];
      d = [0, 0, 0];
      d[k] = v;
    }
    const b = ui.get().brush;
    const ds = designStore.state.get();
    if (!strokeBase) strokeBase = ds.design;
    const begin = !cageDrag.begun;
    cageDrag.begun = true;
    cageDrag.inflight = true;
    const key = cageDrag.key;
    service
      .cage(strokeBase, ds.rev, cageDrag.indices, d, b.symmetric, b.radius, begin)
      .then(commitLayer(key))
      .catch((e) => notify(`Cage edit failed: ${e instanceof Error ? e.message : e}`, 'error'))
      .finally(() => {
        if (cageDrag) cageDrag.inflight = false;
      });
  }

  function runPillar() {
    if (!pillarDrag || pillarDrag.inflight || !down) return;
    const p = scene.dragPoint(last.x, last.y, pillarDrag.start);
    if (!p) return;
    let d: Vec3 = [p[0] - pillarDrag.start[0], p[1] - pillarDrag.start[1], p[2] - pillarDrag.start[2]];
    const axis = ui.get().axis;
    if (axis) {
      const k = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
      const v = d[k]; d = [0, 0, 0]; d[k] = v;
    }
    const ds = designStore.state.get();
    if (!strokeBase) strokeBase = ds.design;
    const begin = !pillarDrag.begun;
    pillarDrag.begun = true;
    pillarDrag.inflight = true;
    const drag = pillarDrag;
    service.pillar(strokeBase, ds.rev, drag.id, d, ui.get().brush.symmetric, begin)
      .then((values) => designStore.update((design) => ({ ...design, body: { ...design.body, values } }), drag.key))
      .catch((e) => notify(`Pillar edit failed: ${e instanceof Error ? e.message : e}`, 'error'))
      .finally(() => { if (pillarDrag === drag) pillarDrag.inflight = false; });
  }

  async function runHoleDrag(x: number, y: number) {
    if (!holeDrag || holeDrag.inflight) return;
    const p = scene.dragPoint(x, y, holeDrag.start);
    if (!p) return;
    const drag = holeDrag;
    drag.inflight = true;
    try {
      const sp = await projectPoint(p);
      if (sp && holeDrag === drag) designStore.update((d) => withHole(d, drag.id, { center: { u: sp.u, v: sp.v } }), drag.key);
    } finally { if (holeDrag === drag) drag.inflight = false; }
  }

  let raf = 0;
  const frame = () => {
    raf = requestAnimationFrame(frame);
    runBrush();
    runCage();
    runPillar();
  };
  raf = requestAnimationFrame(frame);

  const keyHandler = (e: KeyboardEvent) => {
    lastAlt = e.altKey;
    if (e.type !== 'keydown') return;
    const s = ui.get();
    const t = e.target as HTMLElement;
    if (t instanceof HTMLInputElement && t.type === 'text') return;
    if (s.tab === 'sculpt' && (s.sculptMode === 'cage' || s.sculptMode === 'pillars') && !e.ctrlKey && !e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === 'x' || k === 'y' || k === 'z') ui.patch({ axis: s.axis === k ? null : k });
      else if (e.key === 'Escape') ui.patch({ cageSel: [], axis: null });
      else if (k === 'a') ui.patch({ cageSel: [] });
    }
  };
  window.addEventListener('keydown', keyHandler);
  window.addEventListener('keyup', keyHandler);

  const onDown = (e: PointerEvent) => {
    last = lastSample = { x: e.clientX, y: e.clientY };
    lastAlt = e.altKey;
    moved = false;
    const s = ui.get();
    let mode: Mode = 'select';
    if (e.button === 0 && s.tab === 'sculpt' && s.sculptMode === 'brush') {
      const hit = scene.pickShell(e.clientX, e.clientY);
      if (hit) {
        mode = 'brush';
        designStore.endCoalesce();
        strokeBase = null;
        queue = [{ x: e.clientX, y: e.clientY }];
        stroke = { key: `sculpt:${++strokeId}:${Date.now()}`, start: { point: hit.point, normal: hit.normal }, inflight: false, begun: false };
      }
    } else if (e.button === 0 && s.tab === 'sculpt' && s.sculptMode === 'cage') {
      const i = scene.pickCagePoint(e.clientX, e.clientY);
      if (i >= 0) {
        mode = 'cage-drag';
        let sel = s.cageSel;
        if (e.shiftKey) sel = sel.includes(i) ? sel.filter((x) => x !== i) : [...sel, i];
        else if (!sel.includes(i)) sel = [i];
        ui.patch({ cageSel: sel });
        if (sel.length) {
          designStore.endCoalesce();
          strokeBase = null;
          cageDrag = { key: `cage:${++strokeId}:${Date.now()}`, start: scene.cagePoint(i)!, indices: sel, inflight: false, begun: false };
        }
      } else mode = 'cage-box';
    } else if (e.button === 0 && s.tab === 'sculpt' && s.sculptMode === 'pillars') {
      const h = scene.pickPillar(e.clientX, e.clientY);
      if (h) {
        mode = 'pillar-drag';
        designStore.endCoalesce();
        strokeBase = null;
        pillarDrag = { key: `pillar:${h.id}:${++strokeId}:${Date.now()}`, start: h.position, id: h.id, inflight: false, begun: false };
      }
    } else if (e.button === 0 && s.tab === 'panels' && s.holePlace) {
      const hit = scene.pickShell(e.clientX, e.clientY);
      if (hit) { mode = 'hole-place'; void placeHole(hit.point, s.holePlace); }
    } else if (e.button === 0 && s.tab === 'panels') {
      const h = scene.pickHole(e.clientX, e.clientY);
      if (h) {
        mode = 'hole-drag';
        ui.patch({ selection: { kind: 'hole', id: h.id } });
        designStore.endCoalesce();
        holeDrag = { key: `hole-move:${h.id}:${Date.now()}`, id: h.id, start: h.point, inflight: false };
      }
    } else if (e.button === 0 && s.tab === 'fixtures' && s.placeMode && s.selection?.kind === 'fixture') {
      if (scene.pickShell(e.clientX, e.clientY)) {
        mode = 'place';
        void place(e.clientX, e.clientY);
      }
    }
    down = { x: e.clientX, y: e.clientY, mode, shift: e.shiftKey };
    if (mode !== 'select') {
      scene.controls.enabled = false;
      el.setPointerCapture(e.pointerId);
    }
  };

  async function place(x: number, y: number) {
    if (placeBusy) return;
    const sel = ui.get().selection;
    if (sel?.kind !== 'fixture') return;
    const hit = scene.pickShell(x, y);
    if (!hit) return;
    placeBusy = true;
    try {
      const sp = await projectPoint(hit.point);
      if (sp) designStore.update((d) => withFixture(d, sel.id, { anchor: { u: sp.u, v: sp.v } }), `place:${sel.id}`);
    } finally {
      placeBusy = false;
    }
  }

  async function placeHole(point: Vec3, shape: 'circle' | 'rect' | 'slot') {
    const sp = await projectPoint(point);
    if (!sp) return;
    const r = addHole(designStore.design, shape, { u: sp.u, v: sp.v });
    designStore.commit(r.design);
    ui.patch({ selection: { kind: 'hole', id: r.id }, holePlace: null });
  }

  const onMove = (e: PointerEvent) => {
    last = { x: e.clientX, y: e.clientY };
    lastAlt = e.altKey;
    const s = ui.get();
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) moved = true;
    if (down?.mode === 'place') void place(e.clientX, e.clientY);
    if (down?.mode === 'hole-drag') void runHoleDrag(e.clientX, e.clientY);
    if (down?.mode === 'brush' && stroke) {
      // sample along the pointer path (including coalesced events) so fast strokes stay continuous
      const evs = e.getCoalescedEvents?.() ?? [];
      for (const ev of evs.length ? evs : [e]) {
        if (Math.hypot(ev.clientX - lastSample.x, ev.clientY - lastSample.y) >= 6) {
          lastSample = { x: ev.clientX, y: ev.clientY };
          queue.push(lastSample);
          if (queue.length > 40) queue.shift();
        }
      }
    }
    if (down?.mode === 'cage-box') {
      const r = el.parentElement!.getBoundingClientRect();
      rubber.hidden = false;
      rubber.style.left = `${Math.min(down.x, e.clientX) - r.left}px`;
      rubber.style.top = `${Math.min(down.y, e.clientY) - r.top}px`;
      rubber.style.width = `${Math.abs(e.clientX - down.x)}px`;
      rubber.style.height = `${Math.abs(e.clientY - down.y)}px`;
    }
    if (s.tab === 'sculpt' && s.sculptMode === 'brush' && (!down || down.mode === 'brush')) {
      const hit = scene.pickShell(e.clientX, e.clientY);
      scene.showCursor(hit?.point ?? null, hit?.normal ?? null, s.brush.radius);
    } else scene.showCursor(null, null, 0);
  };

  const onUp = (e: PointerEvent) => {
    const d = down;
    down = null;
    scene.controls.enabled = true;
    rubber.hidden = true;
    if (stroke || cageDrag || pillarDrag || holeDrag) {
      runBrush();
      runCage();
      runPillar();
      stroke = null;
      cageDrag = null;
      pillarDrag = null;
      holeDrag = null;
      strokeBase = null;
      queue = [];
      designStore.endCoalesce();
    }
    if (!d) return;
    if (d.mode === 'cage-box') {
      const ids = moved ? scene.cagePointsIn(d.x, d.y, e.clientX, e.clientY) : [];
      const cur = ui.get().cageSel;
      ui.patch({ cageSel: d.shift ? [...new Set([...cur, ...ids])] : ids });
    } else if (d.mode === 'select' && !moved && e.button === 0) {
      select(scene.pickAny(e.clientX, e.clientY));
    }
  };
  const onLeave = () => {
    if (!down) scene.showCursor(null, null, 0);
  };
  const noMenu = (e: Event) => e.preventDefault();
  el.addEventListener('pointerdown', onDown);
  el.addEventListener('contextmenu', noMenu);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  el.addEventListener('pointerleave', onLeave);
  return () => {
    cancelAnimationFrame(raf);
    rubber.remove();
    el.removeEventListener('pointerdown', onDown);
    el.removeEventListener('contextmenu', noMenu);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    el.removeEventListener('pointerleave', onLeave);
    window.removeEventListener('keydown', keyHandler);
    window.removeEventListener('keyup', keyHandler);
  };
}

function select(hit: { part: string; meshName: string } | null) {
  const s = ui.get();
  if (!hit) {
    ui.patch({ selection: null });
    return;
  }
  const fx = designStore.design.fixtures.find((f) => hit.meshName.includes(f.id));
  if (fx) {
    ui.patch({ selection: { kind: 'fixture', id: fx.id }, tab: s.tab === 'panels' ? 'fixtures' : s.tab });
    return;
  }
  const panel = buildStore.get().car?.body.panels.find((p) => p.id === hit.part);
  if (panel) ui.patch({ selection: { kind: 'panel', id: panel.id }, tab: s.tab === 'fixtures' ? 'panels' : s.tab });
  else ui.patch({ selection: null });
}
