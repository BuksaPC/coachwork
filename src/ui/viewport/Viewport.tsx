import { paramFocus, regionForParam } from './param-region';
import { attachPaintEditor } from './paint-editor';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useLazy } from '../lazy-panel';
import { editSelection } from '../../body/select-morph';
import type { BrushStroke } from '../../body';
import type { Vec3 } from '../../core/mesh';
import { setDropHost } from '../state/fixture-drag';
import { builder, buildStore, designStore, downloadBlob, notify, projectPoint, requestView, service, ui } from '../state/app';
import { instanceOfMesh } from '../../parts/light-meshes';
import { addHole, withHole } from '../state/design-ops';
import { useStore } from '../state/store';
import { SceneController, type ViewOptions } from './scene';
import { ReferencePanel } from '../components/ReferencePanel';
import { updateReference } from '../reference/reference';
import { PHOTO_DEFAULTS, type PhotoSettings } from './photo';
import { BlueprintViewerDraw } from './BlueprintViewerDraw';
import { useSession } from '../state/blueprint-session';
import { useBlankBuild } from '../state/blueprint-blank';
import { humanizeIdentifier } from '../components/display-labels';

const loadPhotoPanel = () => import('./PhotoPanel').then((m) => ({ default: m.PhotoPanel }));
type PhotoPanelProps = Parameters<typeof import('./PhotoPanel').PhotoPanel>[0];
/** Photo mode's panel is fetched the first time photo mode opens. */
function PhotoPanel(props: PhotoPanelProps) {
  const { Comp, error } = useLazy(loadPhotoPanel);
  if (error) return <div class="photo-loading" role="alert">Photo mode could not load: {error}</div>;
  return Comp ? <Comp {...props} /> : <div class="photo-loading" role="status">Opening photo mode…</div>;
}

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
  const design = useStore(designStore.state, (s) => s.design);
  const viewerDraw = useSession((s) => s.viewerDraw);
  const blank = useBlankBuild();
  const [photo, setPhoto] = useState<PhotoSettings | null>(null);
  const [photoStatus, setPhotoStatus] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);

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
    setDropHost({
      overCanvas: (x, y) => { const r = scene.domElement.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; },
      pickShell: (x, y) => scene.pickShell(x, y),
      setGhost: (m) => scene.setGhost(m)
    });
    const dbg = window as unknown as { __coachwork?: Record<string, unknown> };
    dbg.__coachwork = { ...dbg.__coachwork, viewport: { pickShell: (x: number, y: number) => scene.pickShell(x, y), hasGhost: () => scene.hasGhost, cameraKey: () => scene.cameraKey(), visibleMeshCount: () => scene.visibleMeshCount(), focusOn: (t: Vec3, e: Vec3) => scene.focusOn(t, e) } };
    // Dragging an installed fixture: the rigid preview follows the pointer; the blended shape replaces it shortly after.
    let refineSeq = 0;
    scene.onRefine = (fixture, delta) => {
      const seq = ++refineSeq;
      service.fixturePreview([fixture]).then((r) => {
        if (seq === refineSeq && scene.hasFixturePreview && r.meshes.length) scene.setFixtureBlended(fixture.id, r.meshes, delta);
      }).catch(() => undefined);
    };
    // Hover/drag a Body or Sculpt control: tint the area it changes (src/ui/viewport/param-region.ts).
    const stopFocus = paramFocus.subscribe(() => { const id = paramFocus.get().id; scene.setRegionHighlight(id ? regionForParam(id) : null); });
    const cleanupPaint = attachPaintEditor(scene);
    const cleanup = attachInteractions(scene);
    const cur = buildStore.get().car;
    if (cur) scene.setCar(cur);
    return () => {
      setDropHost(null);
      scene.onRefine = null;
      stopFocus();
      cleanupPaint();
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
      surfaceView: st.surfaceView,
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
  }, [st.surfaceView, st.wireframe, st.cage, st.xray, st.wheels, st.grid, st.engineView, st.tab, st.selection, st.hoverFixture, st.sculptMode, st.cageSel, car]);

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
    sc.current?.morph.setState(design, st.morph, st.axis, st.brush.symmetric, st.tab === 'sculpt' && st.sculptMode === 'morph');
  }, [design, st.morph, st.axis, st.brush.symmetric, st.tab, st.sculptMode]);

  useEffect(() => {
    sc.current?.lines.setState(design, st.lineEdit.id, st.tab === 'sculpt' && st.sculptMode === 'lines');
  }, [design, st.lineEdit, st.tab, st.sculptMode]);

  useEffect(() => {
    const id = st.selection?.kind === 'fixture' ? st.selection.id : null;
    const current = design.fixtures.find((f) => f.id === id), built = car?.design.fixtures.find((f) => f.id === id);
    const frame = id && current && built && current.anchor.u === built.anchor.u && current.anchor.v === built.anchor.v ? car?.fixtureFrames?.[id] : undefined;
    sc.current?.fixtures.setState(design, id, frame, st.tab === 'fixtures', st.fixtureTransform);
  }, [design, car, st.tab, st.selection, st.fixtureTransform]);

  useEffect(() => {
    sc.current?.setSculptNavigation(st.tab === 'sculpt' || st.tab === 'fixtures');
  }, [st.tab]);

  useEffect(() => {
    if (st.viewRequest) sc.current?.setView(st.viewRequest.preset);
  }, [st.viewRequest]);

  useEffect(() => {
    sc.current?.setReferences(design.references ?? [], st.referenceMatchOnly);
  }, [design.references, st.referenceMatchOnly]);

  useEffect(() => { sc.current?.setBlankBuild(blank); }, [blank, car]);

  useEffect(() => {
    sc.current?.setOrthographic(st.ortho);
  }, [st.ortho]);

  // Dragging the picked reference image: capture the pointer before orbit/sculpt handlers see it.
  useEffect(() => {
    const el = host.current, s = sc.current, id = st.referenceAdjust;
    if (!el || !s || !id) return;
    let drag: { from: [number, number]; start: [number, number] } | null = null;
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const ref = designStore.design.references?.find((r) => r.id === id);
      const p = s.referencePoint(id, e.clientX, e.clientY);
      if (!ref || !p) return;
      e.stopPropagation();
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      drag = { from: p, start: [...ref.offset] as [number, number] };
    };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      const p = s.referencePoint(id, e.clientX, e.clientY);
      if (!p) return;
      const off: [number, number] = [drag.start[0] + p[0] - drag.from[0], drag.start[1] + p[1] - drag.from[1]];
      designStore.update((d) => updateReference(d, id, { offset: off }), `ref:${id}:offset`);
    };
    const up = () => { if (drag) designStore.endCoalesce(); drag = null; };
    el.addEventListener('pointerdown', down, true);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    return () => {
      el.removeEventListener('pointerdown', down, true);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
  }, [st.referenceAdjust]);

  // Photo mode: the viewport covers the app, the editor scene is hidden, and the orbit view is restored on exit.
  const enterPhoto = () => {
    if (!sc.current || glError) return;
    sc.current.enterPhoto();
    setPhotoStatus('');
    setPhoto({ ...PHOTO_DEFAULTS });
  };
  const exitPhoto = () => {
    sc.current?.exitPhoto();
    setPhoto(null);
  };
  useEffect(() => {
    if (photo) sc.current?.applyPhoto(photo);
  }, [photo]);
  useEffect(() => {
    if (!photo) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') exitPhoto(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const savePhoto = async () => {
    const s = sc.current;
    if (!s || !photo || photoBusy) return;
    setPhotoBusy(true);
    setPhotoStatus('Rendering...');
    try {
      const out = await s.capturePhoto(photo.scale, photo.transparent);
      downloadBlob(out.blob, `${design.meta.vehicleId}-photo-${out.width}x${out.height}.png`, 'image/png');
      setPhotoStatus(`Saved ${out.width} x ${out.height} PNG${out.scale < photo.scale ? ` (reduced from ${photo.scale}x to fit the GPU limit)` : ''}`);
    } catch (e) {
      setPhotoStatus(`Render failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setPhotoBusy(false);
    }
  };

  return (
    <div class={photo ? 'viewport photo' : 'viewport'} data-testid="viewport">
      <div class="gl-host" ref={host} />
      {glError && <div class="gl-error">3D view unavailable: {glError}</div>}
      {photo && (
          <PhotoPanel
            settings={photo}
            status={photoStatus}
            busy={photoBusy}
            onChange={(patch) => { setPhoto((p) => (p ? { ...p, ...patch } : p)); }}
            onView={(view) => { setPhoto((p) => (p ? { ...p, view } : p)); sc.current?.photoFrame(view); }}
            onSave={savePhoto}
            onExit={exitPhoto}
          />
      )}
      {!photo && <>
      <div class="vp-bar vp-views vp-full-controls" role="toolbar" aria-label="Camera views">
        {VIEWS.map(([id, label]) => (
          <button key={id} onClick={() => requestView(id)}>
            {label}
          </button>
        ))}
      </div>
      <div class="vp-bar vp-toggles vp-full-controls" role="toolbar" aria-label="Display options">
        <Toggle k="wireframe" label="Wire" />
        <button class={st.surfaceView === 'zebra' ? 'on' : ''} aria-pressed={st.surfaceView === 'zebra'} title="Reflection lines: inspect dents and waviness" onClick={() => ui.patch({ surfaceView: st.surfaceView === 'zebra' ? 'paint' : 'zebra' })}>Zebra</button>
        <button class={st.surfaceView === 'curvature' ? 'on' : ''} aria-pressed={st.surfaceView === 'curvature'} title="Normal-change curvature estimate: blue flat, red tight" onClick={() => ui.patch({ surfaceView: st.surfaceView === 'curvature' ? 'paint' : 'curvature' })}>Curvature</button>
        <Toggle k="cage" label="Cage" />
        <Toggle k="xray" label="X-ray" />
        <Toggle k="wheels" label="Wheels" />
        <Toggle k="grid" label="Grid" />
        <Toggle k="ortho" label="Ortho" />
        <Toggle k="referenceOpen" label="Reference" />
        <button type="button" onClick={enterPhoto} title="Photo mode: hide the editor and render a PNG">Photo</button>
      </div>
      <div class="vp-compact-controls" aria-label="Viewport tools">
        <details class="vp-menu">
          <summary>View <span aria-hidden="true">▾</span></summary>
          <div class="vp-menu-popover" role="toolbar" aria-label="Camera views">
            {VIEWS.map(([id, label]) => (
              <button key={id} onClick={() => requestView(id)}>{label}</button>
            ))}
          </div>
        </details>
        <details class="vp-menu">
          <summary>Display <span aria-hidden="true">▾</span></summary>
          <div class="vp-menu-popover vp-display-menu" role="toolbar" aria-label="Display options">
            <Toggle k="wireframe" label="Wire" />
            <button class={st.surfaceView === 'zebra' ? 'on' : ''} aria-pressed={st.surfaceView === 'zebra'} title="Reflection lines: inspect dents and waviness" onClick={() => ui.patch({ surfaceView: st.surfaceView === 'zebra' ? 'paint' : 'zebra' })}>Zebra</button>
            <button class={st.surfaceView === 'curvature' ? 'on' : ''} aria-pressed={st.surfaceView === 'curvature'} title="Normal-change curvature estimate: blue flat, red tight" onClick={() => ui.patch({ surfaceView: st.surfaceView === 'curvature' ? 'paint' : 'curvature' })}>Curvature</button>
            <Toggle k="cage" label="Cage" />
            <Toggle k="xray" label="X-ray" />
            <Toggle k="wheels" label="Wheels" />
            <Toggle k="grid" label="Grid" />
            <Toggle k="ortho" label="Ortho" />
            <Toggle k="referenceOpen" label="Reference" />
            <button type="button" onClick={enterPhoto} title="Photo mode: hide the editor and render a PNG">Photo</button>
          </div>
        </details>
      </div>
      {st.referenceOpen && <ReferencePanel />}
      {st.tab === 'blueprint' && viewerDraw && <BlueprintViewerDraw scene={sc.current} host={host} />}
      {st.tab === 'sculpt' && st.sculptMode === 'brush' && <div class="vp-hint">Drag on the body to sculpt (Alt inverts). Orbit with the right mouse button, or drag empty space.</div>}
      {st.tab === 'sculpt' && st.sculptMode === 'cage' && (
        <div class="vp-hint">Click or shift-click points, drag a box on empty space to select. Drag a point to move it in the view plane; press X, Y or Z to lock an axis{st.axis ? ` (locked: ${st.axis.toUpperCase()})` : ''}. Right-drag orbits.</div>
      )}
      {st.tab === 'sculpt' && st.sculptMode === 'morph' && <div class="vp-hint">Paint, box or lasso the visible shell. Shift adds · Ctrl/⌘ subtracts · Drag gizmo handles to morph · X/Y/Z lock axes · Right-drag orbits.</div>}
      {st.tab === 'sculpt' && st.sculptMode === 'pillars' && <div class="vp-hint">Drag a pillar handle in the view plane; press X, Y or Z to lock an axis{st.axis ? ` (locked: ${st.axis.toUpperCase()})` : ''}. Right-drag orbits.</div>}
      {st.tab === 'sculpt' && st.sculptMode === 'lines' && <div class="vp-hint">{st.lineEdit.drawing ? 'Click on the body to add line points; Finish drawing or Escape to stop.' : 'Drag a gold line point to reshape the line. Right-drag orbits.'}</div>}
      {st.tab === 'fixtures' && <div class="vp-hint">{st.placeMode ? 'Click the body to place the selected fixture. ' : 'Drag a fixture across the body. '}Parts stay on the body · Gizmo handles slide, rotate or scale · Escape cancels · Right-drag orbits.</div>}
      {st.tab === 'panels' && st.holePlace && <div class="vp-hint">Click the body to place a {humanizeIdentifier(st.holePlace).toLowerCase()} hole.</div>}
      {st.tab === 'panels' && st.selection?.kind === 'hole' && !st.holePlace && <div class="vp-hint">Drag the highlighted hole outline to move it.</div>}
      </>}
    </div>
  );
}

function Toggle({ k, label }: { k: 'wireframe' | 'cage' | 'xray' | 'wheels' | 'grid' | 'ortho' | 'referenceOpen'; label: string }) {
  const on = useStore(ui, (s) => s[k]);
  return (
    <button class={on ? 'on' : ''} aria-pressed={on} onClick={() => ui.patch({ [k]: !on })}>
      {label}
    </button>
  );
}

function attachInteractions(scene: SceneController): () => void {
  const el = scene.renderer.domElement;
  type Mode = 'select' | 'brush' | 'place' | 'cage-drag' | 'cage-box' | 'pillar-drag' | 'hole-drag' | 'hole-place' | 'morph-select' | 'line-edit';
  type Point = { x: number; y: number };
  type AsyncDrag = { inflight: boolean; cancelled: boolean; released: boolean; ended: boolean; pending: Point | null; requested: Point | null };
  let down: { x: number; y: number; mode: Mode; shift: boolean; pointerId: number } | null = null;
  let moved = false;
  let lastSample = { x: 0, y: 0 };
  let queue: { x: number; y: number }[] = [];
  let strokeId = 0;
  let stroke: (AsyncDrag & { key: string; kind: import('../../body').BrushKind; start: { point: Vec3; normal: Vec3 }; begun: boolean }) | null = null;
  let cageDrag: (AsyncDrag & { key: string; start: Vec3; indices: number[]; begun: boolean }) | null = null;
  let pillarDrag: (AsyncDrag & { key: string; start: Vec3; id: string; begun: boolean }) | null = null;
  let holeDrag: (AsyncDrag & { key: string; start: Vec3; id: string }) | null = null;
  let strokeBase: ReturnType<typeof designStore.state.get>['design'] | null = null;
  let lastAlt = false;
  let morphSelect: { ids: number[]; hits: Set<number>; path: [number, number][]; tool: 'paint' | 'box' | 'lasso'; coarse: boolean; op: 'replace' | 'add' | 'subtract' } | null = null;
  const lasso = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  lasso.classList.add('morph-lasso');
  lasso.style.display = 'none';
  const outline = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
  outline.setAttribute('fill', 'rgba(127,214,201,0.12)'); outline.setAttribute('stroke', '#7fd6c9');
  const paintCircle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  paintCircle.setAttribute('fill', 'none'); paintCircle.setAttribute('stroke', '#7fd6c9');
  lasso.append(outline, paintCircle); el.parentElement?.appendChild(lasso);
  function showPaintCursor(x: number, y: number) {
    const s = ui.get(), r = el.getBoundingClientRect();
    if (s.tab !== 'sculpt' || s.sculptMode !== 'morph' || s.morph.tool !== 'paint' || scene.morph.handlesPointer() || scene.morph.dragging || x < r.left || x > r.right || y < r.top || y > r.bottom) return;
    const parent = el.parentElement!.getBoundingClientRect();
    lasso.style.display = 'block'; outline.style.display = 'none'; paintCircle.style.display = '';
    paintCircle.setAttribute('cx', String(x - parent.left)); paintCircle.setAttribute('cy', String(y - parent.top)); paintCircle.setAttribute('r', String(s.morph.radius));
  }
  function paintMorph(x: number, y: number) {
    if (!morphSelect) return;
    for (const i of scene.morph.pickPaint(x, y)) morphSelect.hits.add(i);
    ui.patch({ morph: { ...ui.get().morph, ids: editSelection(morphSelect.ids, [...morphSelect.hits], morphSelect.op) } });
  }
  const rubber = document.createElement('div');
  rubber.className = 'rubber';
  rubber.hidden = true;
  el.parentElement?.appendChild(rubber);

  const commitLayer = (key: string) => (layer: import('../../core/design').SculptLayer) =>
    layer !== designStore.design.body.sculpt &&
    designStore.update((d) => ({ ...d, body: { ...d.body, sculpt: layer } }), key);

  const samePoint = (a: Point | null, b: Point): boolean => !!a && a.x === b.x && a.y === b.y;
  const queueLatest = (drag: AsyncDrag, at: Point) => {
    // If the request already running is for this coordinate, it is already the
    // latest request. Clear any older queued coordinate rather than applying the
    // same final position twice.
    drag.pending = samePoint(drag.requested, at) ? null : at;
  };
  const endDrag = (drag: AsyncDrag, clear: () => void) => {
    if (drag.ended) return;
    drag.ended = true;
    clear();
    designStore.endCoalesce();
  };
  const finishStroke = (drag: NonNullable<typeof stroke>) => {
    if (drag.released && !drag.inflight && !drag.pending && queue.length === 0)
      endDrag(drag, () => { if (stroke === drag) { stroke = null; strokeBase = null; queue = []; } });
  };
  const finishCage = (drag: NonNullable<typeof cageDrag>) => {
    if (drag.released && !drag.inflight && !drag.pending)
      endDrag(drag, () => { if (cageDrag === drag) { cageDrag = null; strokeBase = null; } });
  };
  const finishPillar = (drag: NonNullable<typeof pillarDrag>) => {
    if (drag.released && !drag.inflight && !drag.pending)
      endDrag(drag, () => { if (pillarDrag === drag) { pillarDrag = null; strokeBase = null; } });
  };
  const finishHole = (drag: NonNullable<typeof holeDrag>) => {
    if (drag.released && !drag.inflight && !drag.pending)
      endDrag(drag, () => { if (holeDrag === drag) holeDrag = null; });
  };

  function runBrush() {
    if (!stroke || stroke.inflight || (!down && !stroke.released)) return;
    const activeStroke = stroke;
    const b = ui.get().brush;
    let point: Vec3,
      normal: Vec3,
      delta: Vec3 = [0, 0, 0];
    let at: Point;
    if (activeStroke.kind === 'grab') {
      if (!activeStroke.pending) { finishStroke(activeStroke); return; }
      at = activeStroke.pending; activeStroke.pending = null; activeStroke.requested = at;
      // drag in the camera's view plane at the depth of the grabbed point
      const p = scene.dragPoint(at.x, at.y, activeStroke.start.point);
      if (!p) { finishStroke(activeStroke); return; }
      point = activeStroke.start.point;
      normal = activeStroke.start.normal;
      delta = [p[0] - point[0], p[1] - point[1], p[2] - point[2]];
    } else {
      if (builder.busy()) return;
      const q = queue.shift();
      if (!q) { finishStroke(activeStroke); return; }
      at = q; activeStroke.requested = at;
      const hit = scene.pickShell(q.x, q.y);
      if (!hit) { finishStroke(activeStroke); return; }
      point = hit.point;
      normal = hit.normal;
    }
    const req: BrushStroke = { kind: activeStroke.kind, point, normal, delta, radius: b.radius, strength: b.strength, symmetric: b.symmetric, invert: lastAlt ? !b.invert : b.invert };
    activeStroke.inflight = true;
    const begin = !activeStroke.begun;
    activeStroke.begun = true;
    const ds = designStore.state.get();
    if (!strokeBase) strokeBase = ds.design;
    const key = activeStroke.key;
    service
      .brush(activeStroke.kind === 'grab' ? strokeBase : ds.design, ds.rev, req, begin, activeStroke.kind === 'grab')
      .then((layer) => { if (!activeStroke.cancelled) commitLayer(key)(layer); })
      .catch((e) => { if (!activeStroke.cancelled) notify(`Sculpt failed: ${e instanceof Error ? e.message : e}`, 'error'); })
      .finally(() => {
        activeStroke.inflight = false;
        if (stroke === activeStroke && activeStroke.released) runBrush();
        finishStroke(activeStroke);
      });
  }

  function runCage() {
    if (!cageDrag || cageDrag.inflight || (!down && !cageDrag.released) || !cageDrag.pending) return;
    const activeCage = cageDrag, at = activeCage.pending!; activeCage.pending = null; activeCage.requested = at;
    const p = scene.dragPoint(at.x, at.y, activeCage.start);
    if (!p) { finishCage(activeCage); return; }
    let d: Vec3 = [p[0] - activeCage.start[0], p[1] - activeCage.start[1], p[2] - activeCage.start[2]];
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
    const begin = !activeCage.begun;
    activeCage.begun = true;
    activeCage.inflight = true;
    const key = activeCage.key;
    service
      .cage(strokeBase, ds.rev, activeCage.indices, d, b.symmetric, b.radius, begin)
      .then((layer) => { if (!activeCage.cancelled) commitLayer(key)(layer); })
      .catch((e) => { if (!activeCage.cancelled) notify(`Cage edit failed: ${e instanceof Error ? e.message : e}`, 'error'); })
      .finally(() => {
        activeCage.inflight = false;
        if (cageDrag === activeCage && activeCage.released) runCage();
        finishCage(activeCage);
      });
  }

  function runPillar() {
    if (!pillarDrag || pillarDrag.inflight || (!down && !pillarDrag.released) || !pillarDrag.pending) return;
    const drag = pillarDrag, at = drag.pending!; drag.pending = null; drag.requested = at;
    const p = scene.dragPoint(at.x, at.y, drag.start);
    if (!p) { finishPillar(drag); return; }
    let d: Vec3 = [p[0] - drag.start[0], p[1] - drag.start[1], p[2] - drag.start[2]];
    const axis = ui.get().axis;
    if (axis) {
      const k = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
      const v = d[k]; d = [0, 0, 0]; d[k] = v;
    }
    const ds = designStore.state.get();
    if (!strokeBase) strokeBase = ds.design;
    const begin = !drag.begun;
    drag.begun = true;
    drag.inflight = true;
    service.pillar(strokeBase, ds.rev, drag.id, d, ui.get().brush.symmetric, begin)
      .then((values) => { if (!drag.cancelled) designStore.update((design) => ({ ...design, body: { ...design.body, values } }), drag.key); })
      .catch((e) => { if (!drag.cancelled) notify(`Pillar edit failed: ${e instanceof Error ? e.message : e}`, 'error'); })
      .finally(() => {
        drag.inflight = false;
        if (pillarDrag === drag && drag.released) runPillar();
        finishPillar(drag);
      });
  }

  async function runHoleDrag() {
    if (!holeDrag || holeDrag.inflight || !holeDrag.pending) return;
    const drag = holeDrag, at = drag.pending!; drag.pending = null; drag.requested = at;
    const p = scene.dragPoint(at.x, at.y, drag.start);
    if (!p) { finishHole(drag); return; }
    drag.inflight = true;
    try {
      const sp = await projectPoint(p);
      if (sp && !drag.cancelled && holeDrag === drag) designStore.update((d) => withHole(d, drag.id, { center: { u: sp.u, v: sp.v } }), drag.key);
    } catch (e) {
      if (!drag.cancelled) notify(`Hole move failed: ${e instanceof Error ? e.message : e}`, 'error');
    } finally {
      drag.inflight = false;
      if (holeDrag === drag && drag.released && drag.pending) void runHoleDrag();
      finishHole(drag);
    }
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
    if (t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement || t.isContentEditable) return;
    if (e.key === 'Escape' && down && !['select', 'line-edit'].includes(down.mode)) { onCancel(); e.preventDefault(); return; }
    if (s.tab === 'sculpt' && s.sculptMode === 'lines' && e.key === 'Escape') {
      scene.lines.cancel(); down = null; scene.controls.enabled = true; ui.patch({ lineEdit: { ...s.lineEdit, drawing: false } });
    }
    if (s.tab === 'fixtures' && e.key === 'Escape') { scene.fixtures.cancelDrag(); down = null; ui.patch({ placeMode: false }); }
    if (s.tab === 'sculpt' && (s.sculptMode === 'cage' || s.sculptMode === 'pillars' || s.sculptMode === 'morph') && !e.ctrlKey && !e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === 'x' || k === 'y' || k === 'z') ui.patch({ axis: s.axis === k ? null : k });
      else if (e.key === 'Escape') {
        scene.morph.cancelDrag();
        morphSelect = null; down = null; rubber.hidden = true; lasso.style.display = 'none'; scene.controls.enabled = true;
        ui.patch({ cageSel: [], axis: null, morph: { ...s.morph, ids: [] } });
      }
      else if (k === 'a') ui.patch({ cageSel: [] });
    }
  };
  window.addEventListener('keydown', keyHandler);
  window.addEventListener('keyup', keyHandler);

  const onDown = (e: PointerEvent) => {
    if (scene.photo.active) return;
    // A released asynchronous edit retains its session until its final request
    // settles. Do not overwrite that session with a second pointer gesture.
    if (stroke || cageDrag || pillarDrag || holeDrag) { e.preventDefault(); return; }
    lastSample = { x: e.clientX, y: e.clientY };
    lastAlt = e.altKey;
    moved = false;
    const s = ui.get();
    let mode: Mode = 'select';
    if (e.button === 0 && s.tab === 'sculpt' && s.sculptMode === 'lines') {
      if (scene.lines.down(e.clientX, e.clientY, s.lineEdit.drawing)) mode = 'line-edit';
    } else if (e.button === 0 && s.tab === 'sculpt' && s.sculptMode === 'morph') {
      if (scene.morph.handlesPointer() || scene.morph.dragging) return;
      mode = 'morph-select';
      morphSelect = { ids: [...s.morph.ids], hits: new Set(), path: [[e.clientX, e.clientY]], tool: s.morph.tool, coarse: s.morph.coarse, op: e.ctrlKey || e.metaKey ? 'subtract' : e.shiftKey ? 'add' : 'replace' };
      if (s.morph.tool === 'paint') { paintMorph(e.clientX, e.clientY); showPaintCursor(e.clientX, e.clientY); }
    } else if (e.button === 0 && s.tab === 'sculpt' && s.sculptMode === 'brush') {
      const hit = scene.pickShell(e.clientX, e.clientY);
      if (hit) {
        mode = 'brush';
        strokeBase = null;
        queue = [{ x: e.clientX, y: e.clientY }];
        stroke = { key: `sculpt:${++strokeId}:${Date.now()}`, kind: s.brush.kind, start: { point: hit.point, normal: hit.normal }, inflight: false, begun: false, cancelled: false, pending: null, requested: null, released: false, ended: false };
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
          strokeBase = null;
          cageDrag = { key: `cage:${++strokeId}:${Date.now()}`, start: scene.cagePoint(i)!, indices: sel, inflight: false, begun: false, cancelled: false, pending: null, requested: null, released: false, ended: false };
        }
      } else mode = 'cage-box';
    } else if (e.button === 0 && s.tab === 'sculpt' && s.sculptMode === 'pillars') {
      const h = scene.pickPillar(e.clientX, e.clientY);
      if (h) {
        mode = 'pillar-drag';
        strokeBase = null;
        pillarDrag = { key: `pillar:${h.id}:${++strokeId}:${Date.now()}`, start: h.position, id: h.id, inflight: false, begun: false, cancelled: false, pending: null, requested: null, released: false, ended: false };
      }
    } else if (e.button === 0 && s.tab === 'panels' && s.holePlace) {
      const hit = scene.pickShell(e.clientX, e.clientY);
      if (hit) { mode = 'hole-place'; void placeHole(hit.point, s.holePlace); }
    } else if (e.button === 0 && s.tab === 'panels') {
      const h = scene.pickHole(e.clientX, e.clientY);
      if (h) {
        mode = 'hole-drag';
        ui.patch({ selection: { kind: 'hole', id: h.id } });
        holeDrag = { key: `hole-move:${h.id}:${Date.now()}`, id: h.id, start: h.point, inflight: false, cancelled: false, pending: null, requested: null, released: false, ended: false };
      }
    } else if (e.button === 0 && s.tab === 'fixtures') {
      if (scene.fixtures.handlesPointer() || scene.fixtures.dragging) return;
      const hit = scene.pickAny(e.clientX, e.clientY);
      const fx = hit ? instanceOfMesh(designStore.design.fixtures, hit.meshName) : undefined;
      const placingId = s.placeMode && s.selection?.kind === 'fixture' ? s.selection.id : null;
      const id = placingId ?? fx?.id ?? null;
      if (id && (fx || scene.pickShell(e.clientX, e.clientY))) {
        ui.patch({ selection: { kind: 'fixture', id } });
        // Selection effects run on the next render; initialize the editing frame synchronously for the first drag.
        const frame = buildStore.get().car?.fixtureFrames?.[id];
        scene.fixtures.setState(designStore.design, id, frame, true, s.fixtureTransform);
        if (scene.fixtures.beginSurface(id, !placingId && !!fx && hit!.meshName.startsWith(`fx_${id}_m_`), e.clientX, e.clientY)) {
          mode = 'place';
          if (placingId) scene.fixtures.moveSurface(e.clientX, e.clientY, e.altKey);
        }
      }
    }
    down = { x: e.clientX, y: e.clientY, mode, shift: e.shiftKey, pointerId: e.pointerId };
    if (mode !== 'select') {
      scene.controls.enabled = false;
      el.setPointerCapture(e.pointerId);
    }
  };

  async function placeHole(point: Vec3, shape: 'circle' | 'rect' | 'slot') {
    const sp = await projectPoint(point);
    if (!sp) return;
    const r = addHole(designStore.design, shape, { u: sp.u, v: sp.v });
    designStore.commit(ui.get().holePlaceRecess ? withHole(r.design, r.id, { recess: { depth: 0.05, material: 'black', edgeRadius: 0.004, draft: 5, backAngle: 0, edgeStyle: 'round' } }) : r.design);
    ui.patch({ selection: { kind: 'hole', id: r.id }, holePlace: null });
  }

  const onMove = (e: PointerEvent) => {
    if (down && e.pointerId !== down.pointerId) return;
    lastAlt = e.altKey;
    const s = ui.get();
    if (s.tab === 'sculpt' && s.sculptMode === 'morph' && s.morph.tool === 'paint') {
      lasso.style.display = 'none';
      showPaintCursor(e.clientX, e.clientY);
    }
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) moved = true;
    if (down?.mode === 'line-edit') scene.lines.move(e.clientX, e.clientY);
    if (down?.mode === 'place' && moved) scene.fixtures.moveSurface(e.clientX, e.clientY, e.altKey);
    if (down?.mode === 'hole-drag' && holeDrag) { queueLatest(holeDrag, { x: e.clientX, y: e.clientY }); void runHoleDrag(); }
    if (down?.mode === 'cage-drag' && cageDrag) queueLatest(cageDrag, { x: e.clientX, y: e.clientY });
    if (down?.mode === 'pillar-drag' && pillarDrag) queueLatest(pillarDrag, { x: e.clientX, y: e.clientY });
    if (down?.mode === 'brush' && stroke) {
      if (stroke.kind === 'grab') queueLatest(stroke, { x: e.clientX, y: e.clientY });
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
    if (down?.mode === 'morph-select' && morphSelect) {
      if (morphSelect.tool === 'paint') {
        const path = morphSelect.path, prev = path[path.length - 1];
        const distance = Math.hypot(e.clientX - prev[0], e.clientY - prev[1]);
        if (distance >= 4) {
          const samples = Math.min(20, Math.ceil(distance / Math.max(4, s.morph.radius / 2)));
          for (let i = 1; i <= samples; i++) paintMorph(prev[0] + (e.clientX - prev[0]) * i / samples, prev[1] + (e.clientY - prev[1]) * i / samples);
          path.push([e.clientX, e.clientY]);
        }
      } else if (morphSelect.tool === 'lasso') {
        const path = morphSelect.path, p = path[path.length - 1];
        if (Math.hypot(e.clientX - p[0], e.clientY - p[1]) >= 3) path.push([e.clientX, e.clientY]);
        const r = el.parentElement!.getBoundingClientRect();
        lasso.style.display = 'block'; outline.style.display = ''; paintCircle.style.display = 'none';
        outline.setAttribute('points', path.map(([x, y]) => `${x - r.left},${y - r.top}`).join(' '));
      }
    }
    if (down?.mode === 'cage-box' || down?.mode === 'morph-select' && morphSelect?.tool === 'box') {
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
    if (!d || e.pointerId !== d.pointerId) return;
    if (d?.mode === 'line-edit') scene.lines.up();
    if (d?.mode === 'place') {
      if (moved) scene.fixtures.moveSurface(e.clientX, e.clientY, e.altKey);
      void scene.fixtures.endSurface();
      ui.patch({ placeMode: false });
    }
    if (d?.mode === 'morph-select' && morphSelect) {
      const ms = morphSelect;
      if (ms.tool === 'paint') paintMorph(e.clientX, e.clientY);
      else {
        const polygon: [number, number][] = ms.tool === 'box' ? [[d.x, d.y], [e.clientX, d.y], [e.clientX, e.clientY], [d.x, e.clientY]] : [...ms.path, [e.clientX, e.clientY]];
        const ids = moved ? scene.morph.pickPolygon(polygon) : scene.morph.pickPaint(e.clientX, e.clientY);
        ui.patch({ morph: { ...ui.get().morph, ids: editSelection(ms.ids, ids, ms.op) } });
      }
      morphSelect = null;
    }
    lasso.style.display = 'none';
    down = null;
    scene.controls.enabled = true;
    rubber.hidden = true;
    const at = { x: e.clientX, y: e.clientY };
    if (d.mode === 'brush' && stroke) {
      stroke.released = true;
      if (stroke.kind === 'grab') queueLatest(stroke, at);
      else if (!samePoint(stroke.requested, at) && !samePoint(queue.at(-1) ?? null, at)) queue.push(at);
      runBrush(); finishStroke(stroke);
    }
    if (d.mode === 'cage-drag' && cageDrag) { cageDrag.released = true; queueLatest(cageDrag, at); runCage(); finishCage(cageDrag); }
    if (d.mode === 'pillar-drag' && pillarDrag) { pillarDrag.released = true; queueLatest(pillarDrag, at); runPillar(); finishPillar(pillarDrag); }
    if (d.mode === 'hole-drag' && holeDrag) { holeDrag.released = true; queueLatest(holeDrag, at); void runHoleDrag(); finishHole(holeDrag); }
    if (d.mode === 'cage-box') {
      const ids = moved ? scene.cagePointsIn(d.x, d.y, e.clientX, e.clientY) : [];
      const cur = ui.get().cageSel;
      ui.patch({ cageSel: d.shift ? [...new Set([...cur, ...ids])] : ids });
    } else if (d.mode === 'select' && !moved && e.button === 0) {
      select(scene.pickAny(e.clientX, e.clientY));
    }
  };
  const onCancel = (event?: PointerEvent) => {
    if (event && down && event.pointerId !== down.pointerId) return;
    const previous = morphSelect;
    const active = stroke ?? cageDrag ?? pillarDrag ?? holeDrag;
    if (active) { active.cancelled = true; active.pending = null; active.released = true; endDrag(active, () => undefined); }
    morphSelect = null; down = null; rubber.hidden = true; lasso.style.display = 'none';
    stroke = null; cageDrag = null; pillarDrag = null; holeDrag = null; strokeBase = null; queue = [];
    if (previous) ui.patch({ morph: { ...ui.get().morph, ids: previous.coarse === ui.get().morph.coarse ? previous.ids : [] } });
    scene.fixtures.cancelDrag(); scene.morph.cancelDrag(); scene.lines.cancel(); scene.controls.enabled = true;
  };
  const stopUiWatch = ui.subscribe(() => {
    const s = ui.get();
    if (s.tab !== 'fixtures' && scene.fixtures.dragging) { scene.fixtures.cancelDrag(); if (down?.mode === 'place') down = null; }
    if (s.tab !== 'sculpt' || s.sculptMode !== 'morph') lasso.style.display = 'none';
    if (down?.mode === 'line-edit' && (s.tab !== 'sculpt' || s.sculptMode !== 'lines')) onCancel();
    if (morphSelect && (s.tab !== 'sculpt' || s.sculptMode !== 'morph' || s.morph.tool !== morphSelect.tool || s.morph.coarse !== morphSelect.coarse)) onCancel();
    if (down && ((down.mode === 'brush' && (s.tab !== 'sculpt' || s.sculptMode !== 'brush')) || (down.mode.startsWith('cage-') && (s.tab !== 'sculpt' || s.sculptMode !== 'cage')) || (down.mode === 'pillar-drag' && (s.tab !== 'sculpt' || s.sculptMode !== 'pillars')) || (down.mode.startsWith('hole-') && s.tab !== 'panels') || (down.mode === 'place' && s.tab !== 'fixtures'))) onCancel();
  });
  const stopDesignWatch = designStore.state.subscribe(() => { if (morphSelect) onCancel(); });
  const onLeave = () => {
    if (!down) { scene.showCursor(null, null, 0); lasso.style.display = 'none'; }
  };
  const noMenu = (e: Event) => e.preventDefault();
  el.addEventListener('pointerdown', onDown);
  el.addEventListener('contextmenu', noMenu);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  el.addEventListener('pointerleave', onLeave);
  window.addEventListener('pointercancel', onCancel);
  return () => {
    onCancel();
    cancelAnimationFrame(raf);
    rubber.remove();
    lasso.remove();
    stopUiWatch(); stopDesignWatch();
    window.removeEventListener('pointercancel', onCancel);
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
  const fx = instanceOfMesh(designStore.design.fixtures, hit.meshName);
  if (fx) {
    ui.patch({ selection: { kind: 'fixture', id: fx.id }, tab: 'fixtures' });
    return;
  }
  const panel = buildStore.get().car?.body.panels.find((p) => p.id === hit.part);
  if (panel) ui.patch({ selection: { kind: 'panel', id: panel.id }, tab: s.tab === 'fixtures' ? 'panels' : s.tab });
  else ui.patch({ selection: null });
}
