import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ALL_BLUEPRINT_CURVES as BLUEPRINT_CURVES, blueprintBounds, curveDef, insertHandle, moveHandle, removeHandle, sampleCurve, surfaceCurves, toggleCorner } from '../../body/blueprint';
import type { BlueprintCurve, BlueprintHandle, ReferenceImage, ReferenceView } from '../../core/design';
import { buildStore, designStore, notify, ui } from '../state/app';
import { PanelLinesBar } from './PanelLinesBar';
import { DASH, roleColor, roleInfo, roleStyle } from '../../body/blueprint-roles';
import { Hint, Legend, MissingLines, RoleBox, RolePicker, Swatch } from './BlueprintRoles';
import { addDrawnLine, allCurves, BLUEPRINT_TEMPLATES, deleteCurve, reassignRole, storedH, startFromTemplate, startFromBlank, packageFloors, clearBlueprint, fitDesign, patchBlueprint, patchCurve, setBlueprintEnabled, startFromBody } from '../state/blueprint-ops';
import { useStore } from '../state/store';
import { calibrateTwoPoints, targetsWithLength, updateReference } from '../reference/reference';
import { sampleLoop } from '../../body/blueprint-features';
import { BlueprintFidelity, BuiltOverlay } from './BlueprintFidelity';
import { BlueprintDrawingTools, PackagingOverlay, InferenceReport } from './BlueprintDrawingTools';
import type { BlueprintSolveResult } from '../../body/blueprint-solve';

const VIEWS: { id: ReferenceView; label: string }[] = [{ id: 'side', label: 'Side' }, { id: 'top', label: 'Top' }, { id: 'front', label: 'Front' }, { id: 'rear', label: 'Rear' }];

/** A line being drawn: placing points, or placed and waiting for its role. `role` is set when drawing a specific role (Missing lines, legend). */
export interface DrawState { stage: 'place' | 'assign'; pts: BlueprintHandle[]; role?: string }

/** Plane coordinates of a curve handle for a view: sections store world x, the rear view looks along -x. */
const toPlane = (view: ReferenceView, h: number) => (view === 'rear' ? -h : h);
const fromPlane = (view: ReferenceView, h: number) => (view === 'rear' ? -h : h);

export function BlueprintTab() {
  const bp = useStore(designStore.state, (s) => s.design.body.blueprint);
  const values = useStore(designStore.state, (s) => s.design.body.values);
  const wheels = useStore(designStore.state, (s) => s.design.wheels);
  const refs = useStore(designStore.state, (s) => s.design.references) ?? [];
  const layout = useStore(buildStore, (s) => s.car?.body.layout);
  const [view, setView] = useState<ReferenceView>('side');
  const [sel, setSel] = useState<{ id: string; i: number } | null>(null);
  const [info, setInfo] = useState<string>('');
  const [inference, setInference] = useState<BlueprintSolveResult | null>(null);
  const [showBuilt, setShowBuilt] = useState(false);
  const [showPackaging, setShowPackaging] = useState(true);
  const [hl, setHl] = useState<string | null>(null);
  const [draw, setDraw] = useState<DrawState | null>(null);
  const [roleMsg, setRoleMsg] = useState('');
  const template = useStore(designStore.state, (s) => s.design.body.template);
  const enabled = !!bp?.enabled;
  const selId = sel?.id ?? hl;
  const changeView = (v: ReferenceView) => { setView(v); setSel(null); setHl(null); setDraw(null); setRoleMsg(''); };

  const doFit = (key?: string) => {
    let msg = '';
    let report: BlueprintSolveResult | null = null;
    designStore.update((d) => {
      const r = fitDesign(d);
      report = r.result;
      if (r.result) msg = `Fitted ${r.result.constrained} points, worst constrained cage miss ${(r.result.residual * 1000).toFixed(1)} mm${r.result.fit.strength < 0.999 ? `; eased to ${Math.round(r.result.fit.strength * 100)}% to avoid folds` : ''}.${r.result.warnings.length ? ' ' + r.result.warnings.join(' ') : ''}`;
      return r.design;
    }, key);
    setInfo(msg); setInference(report);
  };

  /** Start drawing: any line (role picked afterwards) or one specific role (switches to its view). */
  const startDraw = (role?: string) => {
    const r = role ? roleInfo(role) : undefined;
    if (r) setView(r.views[0]);
    setSel(null); setHl(null); setRoleMsg(''); setInfo('');
    setDraw({ stage: 'place', pts: [], role });
  };
  const cancelDraw = () => { setDraw(null); setRoleMsg(''); };
  /** Gives the drawn points a role: stores the curve like an extracted one. */
  const assign = (roleId: string, replace: boolean, pts: BlueprintHandle[], dv: ReferenceView) => {
    let res: ReturnType<typeof addDrawnLine> | null = null;
    designStore.update((d) => { res = addDrawnLine(d, roleId, pts, dv, replace); return res.design; });
    const r = res as ReturnType<typeof addDrawnLine> | null;
    if (!r || r.error) { setRoleMsg(r?.error ?? 'Could not add the line.'); setDraw({ stage: 'assign', pts, role: undefined }); return; }
    setDraw(null); setRoleMsg(''); setHl(roleId); setSel(null);
    setInfo(`${roleInfo(roleId)?.label} ${r.replaced ? 'replaced' : 'added'}. Press Fit to apply it${roleInfo(roleId)?.store === 'panelLines' ? ' (then Apply panel lines)' : ''}.`);
    if (designStore.design.body.blueprint?.live) doFit('bp:live');
  };
  const finishDraw = (dropLast = false) => {
    if (!draw || draw.stage !== 'place') return;
    // a double-click delivers two clicks: the second is not a new point
    const pts = dropLast ? draw.pts.slice(0, -1) : draw.pts;
    if (pts.length < 3) { setRoleMsg('Place at least 3 points, then double-click or press Enter.'); setDraw({ ...draw, pts }); return; }
    setRoleMsg('');
    if (draw.role) assign(draw.role, false, pts, view); else setDraw({ stage: 'assign', pts });
  };
  useEffect(() => {
    if (!draw) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
      if (e.key === 'Escape') { cancelDraw(); e.preventDefault(); }
      else if (draw.stage === 'place' && e.key === 'Enter') { finishDraw(); e.preventDefault(); }
      else if (draw.stage === 'place' && e.key === 'Backspace') { setDraw({ ...draw, pts: draw.pts.slice(0, -1) }); e.preventDefault(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  /** Legend / checklist click: select a drawn line (switching view) or start drawing an undrawn role. */
  const pickRole = (id: string) => {
    const r = roleInfo(id);
    if (!r || !bp) return;
    if (allCurves(bp).some((c) => c.id === id)) { setView(r.views[0]); setSel(null); setHl(id); setDraw(null); setRoleMsg(''); }
    else startDraw(id);
  };
  const reassign = (to: string, replace: boolean) => {
    if (!selId) return;
    let res: ReturnType<typeof reassignRole> | null = null;
    designStore.update((d) => { res = reassignRole(d, selId, to, replace); return res.design; });
    const r = res as ReturnType<typeof reassignRole> | null;
    if (r?.error) { setRoleMsg(r.error); return; }
    setRoleMsg(''); setSel(null); setHl(to);
    setInfo(`Line is now ${roleInfo(to)?.label}. Press Fit to apply it.`);
    if (designStore.design.body.blueprint?.live) doFit('bp:live');
  };

  return (
    <div class="stack" data-testid="blueprint-tab">
      <div class="stack">
        <div class="row-actions"><button class="btn primary" data-testid="bp-start-blank" onClick={() => { designStore.update(startFromBlank); setSel(null); setHl(null); setDraw(null); setInfo('Blank drawing workspace ready. Draw the profile, plan, glass and arches, then Fit.'); }}>Start from blank<Hint id="blueprint.blank" /></button></div>
        <span class="field-label">Optional template presets</span>
        <div class="row-actions wrap" role="list" aria-label="Curve templates">
          {BLUEPRINT_TEMPLATES.map((t) => <button class="btn small" role="listitem" key={t.id} data-testid={`bp-template-${t.id}`} title={`Replace the body with a ${t.label} and its editable curves (no images needed)`}
            onClick={() => { designStore.update((d) => startFromTemplate(d, t.id)); setSel(null); setInfo(`${t.label} curves loaded and fitted.`); }}>{t.label}</button>)}
        </div>
      </div>
      <div class="stack">
        <span class="field-label">Body driven by<Hint id="blueprint.enabled" /></span>
        <div class="mode-seg" role="radiogroup" aria-label="Body driven by">
          <button role="radio" aria-checked={!enabled} class={!enabled ? 'on' : ''} onClick={() => designStore.update((d) => setBlueprintEnabled(d, false))}>Sliders / Sculpt</button>
          <button role="radio" aria-checked={enabled} class={enabled ? 'on' : ''} onClick={() => { designStore.update((d) => setBlueprintEnabled(d, true)); }}>Blueprint curves</button>
        </div>
        {!enabled && <p class="muted">Blueprint is off: the body is built from the sliders, sculpt, morphs and lines exactly as before. Curves are kept but ignored.</p>}
        {enabled && <p class="muted">{bp?.inferGlobals === false ? 'Fit keeps your body sliders and solves cabin pins and the local cage. Enable inference below to derive dimensions from the drawing.' : 'Fit first infers global body sliders from the drawing, then fits the local cage. Undrawn dimensions retain their defaults.'} Sculpt, morphs and lines apply on top.</p>}
      </div>

      <div class="row-actions wrap">
        <button class="btn" title="Measure the current body and turn its main lines into editable curves" onClick={() => { designStore.update((d) => startFromBody(d)); setSel(null); setInfo('Curves measured from the current body.'); }}>Start from current body</button>
        <button class="btn" onClick={() => ui.patch({ referenceOpen: !ui.get().referenceOpen })}>Reference images…</button>
        {bp && <button class="btn" onClick={() => { designStore.update((d) => clearBlueprint(d)); setSel(null); }}>Remove blueprint</button>}
      </div>

      {!bp && <p class="muted">Start from blank and draw lines over the grid or reference images. Templates and Start from current body are optional curve presets. Hover the (i) marks for help.</p>}

      {bp && <>
        <div class="row-actions wrap">
          <button class="btn primary" data-testid="blueprint-fit" title="Fit the body control cage to the curves" onClick={() => doFit()}>Fit<Hint id="blueprint.fit" /></button>
          <label class="check"><input type="checkbox" checked={!!bp.live} onChange={(e) => designStore.update((d) => patchBlueprint(d, { live: e.currentTarget.checked }))} />Live fit<Hint id="blueprint.live" /></label>
          <span class="muted mono" data-testid="blueprint-strength">{bp.fit ? `Fit ${Math.round(bp.fit.strength * 100)}%` : 'Not fitted'}<Hint id="blueprint.strength" /></span>
        </div>
        {info && <p class={/held at the limit/.test(info) ? 'warn-text' : 'muted'} role="status" data-testid="blueprint-info">{info}</p>}
        <label class="check"><input type="checkbox" checked={bp.inferGlobals !== false} onChange={e => designStore.update(d => patchBlueprint(d, { inferGlobals: e.currentTarget.checked }))} />Infer body sliders before Fit<Hint id="blueprint.inferGlobals" /></label>
        <InferenceReport result={bp.fit === inference?.fit ? inference : null} />
        <BlueprintDrawingTools />
        <BlueprintFidelity />
        <label class="check"><input type="checkbox" checked={showPackaging} onChange={e => setShowPackaging(e.currentTarget.checked)} />Show packaging limits<Hint id="blueprint.packaging" /></label>
        <label class="check"><input type="checkbox" data-testid="blueprint-show-built" checked={showBuilt} onChange={(e) => setShowBuilt(e.currentTarget.checked)} />Show the built car's lines<Hint id="blueprint.overlay" /></label>

        <div class="mode-seg" role="tablist" aria-label="Blueprint view">
          {VIEWS.map((v) => <button role="tab" aria-selected={view === v.id} class={view === v.id ? 'on' : ''} onClick={() => changeView(v.id)}>{v.label}</button>)}
        </div>
        <Editor view={view} sel={sel} setSel={setSel} onFit={() => doFit('bp:live')} layout={layout} refs={refs} values={values} wheels={wheels} showBuilt={showBuilt} showPackaging={showPackaging}
          selId={selId} setHl={setHl} draw={draw} setDraw={setDraw} onStartDraw={() => startDraw()} onFinishDraw={finishDraw} onCancelDraw={cancelDraw} drawMsg={draw?.stage === 'place' ? roleMsg : ''} />
        {draw?.stage === 'assign' && <RolePicker view={view} bp={bp} points={draw.pts.length} error={roleMsg}
          onPick={(id, replace) => assign(id, replace, draw.pts, view)} onCancel={cancelDraw} />}
        <Legend bp={bp} view={view} selId={selId} onPick={pickRole} />
        <MissingLines bp={bp} template={template} onDraw={(id) => startDraw(id)} />
        <CurveList view={view} selId={selId} select={(id) => { setSel(null); setHl(id); setRoleMsg(''); }} />
        {selId && !draw && <RoleBox bp={bp} selId={selId} error={roleMsg} onReassign={reassign}
          onDelete={() => { designStore.update((d) => deleteCurve(d, selId)); setSel(null); setHl(null); setRoleMsg(''); }} />}
        <PanelLinesBar />
        <Handle sel={sel} setSel={setSel} onFit={() => bp.live && doFit('bp:live')} />
      </>}
    </div>
  );
}

function CurveList({ view, selId, select }: { view: ReferenceView; selId: string | null; select(id: string): void }) {
  const bp = useStore(designStore.state, (s) => s.design.body.blueprint)!;
  const list = allCurves(bp).filter((c) => c.view === view);
  return (
    <div class="stack" role="list" aria-label="Curves in this view">
      {list.map((c) => {
        const def = curveDef(c.id)!;
        return (
          <div class="check bp-curve-row" key={c.id} role="listitem" data-selected={selId === c.id ? 'true' : undefined}>
            <input type="checkbox" aria-label={`Show ${def.label}`} checked={c.visible !== false} onChange={(e) => designStore.update((d) => patchCurve(d, { ...c, visible: e.currentTarget.checked }))} />
            <Swatch id={c.id} />
            <button type="button" class="bp-linklike" data-testid={`curve-${c.id}`} onClick={() => select(c.id)}>{def.label}</button>
            <span class="muted">{c.points.length} handles{selId === c.id ? ' (selected)' : ''}</span>
          </div>
        );
      })}
      <p class="muted">Drag handles. Double-click a curve to add a handle; Delete removes the selected one. Scroll to zoom, drag empty space to pan.</p>
    </div>
  );
}

function Handle({ sel, setSel, onFit }: { sel: { id: string; i: number } | null; setSel(s: { id: string; i: number } | null): void; onFit(): void }) {
  const bp = useStore(designStore.state, (s) => s.design.body.blueprint)!;
  const c = sel && allCurves(bp).find((x) => x.id === sel.id);
  const p = c && sel && c.points[sel.i];
  if (!c || !p || !sel) return null;
  const set = (n: BlueprintCurve) => { designStore.update((d) => patchCurve(d, n), 'bp:field'); };
  return (
    <div class="stack selected-box" data-testid="blueprint-handle">
      <div class="row-actions wrap">
        <strong>{curveDef(c.id)?.label} #{sel.i + 1}</strong>
        <button class={`btn small ${p.corner ? 'on' : ''}`} aria-pressed={!!p.corner} onClick={() => { set(toggleCorner(c, sel.i)); onFit(); }}>{p.corner ? 'Corner' : 'Smooth'}<Hint id="blueprint.corner" /></button>
        <button class="btn small" disabled={c.points.length <= 3 || sel.i === 0 || sel.i === c.points.length - 1} onClick={() => { set(removeHandle(c, sel.i)); setSel(null); onFit(); }}>Delete</button>
      </div>
      <div class="row-actions">
        {(['h', 'v'] as const).map((k) => <label class="field" key={k}><span>{k === 'h' ? 'Horizontal' : 'Vertical'} (mm)</span>
          <input class="numeric mono" type="number" step={5} value={Math.round(p[k] * 1000)} onChange={(e) => { const v = +e.currentTarget.value / 1000; if (Number.isFinite(v)) { set(moveHandle(c, sel.i, k === 'h' ? v : p.h, k === 'v' ? v : p.v)); onFit(); designStore.endCoalesce(); } }} /></label>)}
      </div>
    </div>
  );
}

interface EditorProps { view: ReferenceView; sel: { id: string; i: number } | null; setSel(s: { id: string; i: number } | null): void; onFit(): void; layout: unknown; refs: ReferenceImage[]; values: unknown; wheels: unknown; showBuilt?: boolean; showPackaging?: boolean; selId: string | null; setHl(id: string | null): void; draw: DrawState | null; setDraw(d: DrawState | null): void; onStartDraw(): void; onFinishDraw(dropLast?: boolean): void; onCancelDraw(): void; drawMsg: string }

function Editor({ view, sel, setSel, onFit, refs, values, wheels, showBuilt, showPackaging, selId, setHl, draw, setDraw, onStartDraw, onFinishDraw, onCancelDraw, drawMsg }: EditorProps) {
  const bp = useStore(designStore.state, (s) => s.design.body.blueprint)!;
  const svg = useRef<SVGSVGElement>(null);
  const design = useStore(designStore.state, s => s.design);
  const floors = useMemo(() => showPackaging && view === 'side' ? packageFloors(design) : [], [design, showPackaging, view]);
  const layout = useStore(buildStore, (s) => s.car?.body.layout);
  const bounds = useMemo(() => blueprintBounds(designStore.design), [values, wheels]);
  const surf = useMemo(() => surfaceCurves(designStore.design), [values, wheels, bp.fit, bp.enabled, bp.curves.length]);
  const frame = useMemo(() => {
    const pad = 0.35;
    if (view === 'side') return { x: bounds.yF - pad, y: -(bounds.zMax + pad), w: bounds.yR - bounds.yF + 2 * pad, h: bounds.zMax + 2 * pad };
    if (view === 'top') return { x: -bounds.xMax - pad, y: -(bounds.yR + pad), w: 2 * bounds.xMax + 2 * pad, h: bounds.yR - bounds.yF + 2 * pad };
    return { x: -bounds.xMax - pad, y: -(bounds.zMax + pad), w: 2 * bounds.xMax + 2 * pad, h: bounds.zMax + 2 * pad };
  }, [view, bounds]);
  const [vb, setVb] = useState<{ view: ReferenceView; x: number; y: number; w: number; h: number } | null>(null);
  const box = vb && vb.view === view ? vb : { view, ...frame };
  const drag = useRef<{ kind: 'handle'; id: string; i: number; last: number } | { kind: 'pan'; x: number; y: number } | null>(null);
  const [calib, setCalib] = useState<{ id: string; pts: { x: number; y: number }[] } | null>(null);
  const images = refs.filter((r) => r.view === view && r.visible);
  const unit = box.w / 600;

  const toSvg = (e: { clientX: number; clientY: number }) => {
    const el = svg.current!, m = el.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const pt = el.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const q = pt.matrixTransform(m.inverse());
    return { x: q.x, y: q.y };
  };
  const planeOf = (q: { x: number; y: number }) => ({ h: q.x, v: -q.y });
  const curvePlane = (c: BlueprintCurve) => c.points.map((p) => ({ ...p, h: toPlane(view, p.h) }));
  const closedOf = (c: BlueprintCurve) => { const d = curveDef(c.id); return !!d && 'closed' in d && !!d.closed; };
  const isLoop = (c: BlueprintCurve) => { const d = curveDef(c.id); return !!d && 'kind' in d && d.kind === 'loop'; };
  const pathOf = (c: BlueprintCurve, mirror: boolean) => 'M' + (isLoop(c) ? sampleLoop : sampleCurve)((closedOf(c) ? [...curvePlane(c), { ...curvePlane(c)[0], corner: true }] : curvePlane(c)).map((p) => (mirror ? { ...p, h: -p.h } : p))).map(([h, v]) => `${h.toFixed(4)},${(-v).toFixed(4)}`).join('L');
  // half curves (sections, plan) are mirrored; closed outlines (windscreen, rear window, panel loops) are drawn whole
  const mirrored = (c: BlueprintCurve) => { const d = curveDef(c.id); return !!d && d.view !== 'side' && !isLoop(c) && !closedOf(c); };

  const place = (c: BlueprintCurve, i: number, q: { x: number; y: number }, commit: boolean) => {
    const pl = planeOf(q), def = curveDef(c.id)!;
    // handles store world x in the rear view (the plane looks along -x); the other views store the plane value
    const h = fromPlane(view, pl.h);
    designStore.update((d) => {
      const cur = d.body.blueprint && allCurves(d.body.blueprint).find((x) => x.id === c.id);
      return cur ? patchCurve(d, moveHandle(cur, i, h, pl.v)) : d;
    }, `bp:drag:${c.id}:${i}`);
    if (bp.live && commit) onFit();
  };

  const down = (e: PointerEvent) => {
    const q = toSvg(e);
    if (calib) {
      const r = refs.find((x) => x.id === calib.id);
      if (!r) return;
      const pl = planeOf(q), fx = r.flipX ? -1 : 1, fy = r.flipY ? -1 : 1;
      const px = r.width / 2 + (pl.h - r.offset[0]) / (r.scale * fx), py = r.height / 2 + (r.offset[1] - pl.v) / (r.scale * fy);
      const pts = [...calib.pts, { x: px, y: py }];
      if (pts.length < 2) { setCalib({ ...calib, pts }); return; }
      if (!layout) { notify('Waiting for the car to build.', 'error'); setCalib(null); return; }
      const t = targetsWithLength(r.view, layout, r.view === 'front' ? layout.trackFront : r.view === 'rear' ? layout.trackRear : layout.wheelbase);
      const c = calibrateTwoPoints(r, pts[0], pts[1], t.a, t.b);
      if (!c) notify('Click two different points.', 'error');
      else { designStore.update((d) => updateReference(d, r.id, c)); notify(`Scaled to ${t.lengthLabel.toLowerCase()} ${t.length.toFixed(2)} m.`); }
      setCalib(null);
      return;
    }
    if (draw?.stage === 'place') {
      // Draw line: every click places a point (over the reference image or the plain grid)
      e.preventDefault();
      svg.current?.focus();
      setDraw({ ...draw, pts: [...draw.pts, { h: Math.round(q.x * 1e5) / 1e5, v: Math.round(-q.y * 1e5) / 1e5 }] });
      return;
    }
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    drag.current = { kind: 'pan', x: e.clientX, y: e.clientY };
    setSel(null); setHl(null);
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'handle') {
      const c = allCurves(bp).find((x) => x.id === d.id);
      if (!c) return;
      const now = performance.now(), commit = now - d.last > 90;
      if (commit) d.last = now;
      place(c, d.i, toSvg(e), commit);
    } else {
      const el = svg.current!.getBoundingClientRect(), k = box.w / el.width;
      setVb({ ...box, x: box.x - (e.clientX - d.x) * k, y: box.y - (e.clientY - d.y) * k });
      d.x = e.clientX; d.y = e.clientY;
    }
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === 'handle') { if (bp.live) onFit(); designStore.endCoalesce(); }
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const q = toSvg(e), f = e.deltaY > 0 ? 1.15 : 1 / 1.15;
    setVb({ view, x: q.x - (q.x - box.x) * f, y: q.y - (q.y - box.y) * f, w: box.w * f, h: box.h * f });
  };
  const startHandle = (e: PointerEvent, id: string, i: number) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    drag.current = { kind: 'handle', id, i, last: 0 };
    setSel({ id, i });
  };
  const addAt = (e: MouseEvent, c: BlueprintCurve) => {
    const pl = planeOf(toSvg(e));
    designStore.update((d) => patchCurve(d, insertHandle(c, fromPlane(view, pl.h), pl.v)));
  };
  const key = (e: KeyboardEvent) => {
    if (draw) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
      const c = allCurves(bp).find((x) => x.id === sel.id);
      if (c) { designStore.update((d) => patchCurve(d, removeHandle(c, sel.i))); setSel(null); onFit(); e.preventDefault(); }
    }
  };
  const curves = allCurves(bp).filter((c) => c.view === view);
  const sideImg = images.find((r) => r.view === 'side' || r.view === 'top') ?? images[0];

  return (
    <div class="bp-editor" data-testid="blueprint-editor">
      <svg ref={svg} class={`${calib ? 'calibrating' : ''} ${draw?.stage === 'place' ? 'drawing' : ''}`} viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} tabIndex={0} role="application" aria-label={`${view} blueprint view`}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel} onKeyDown={key} onDblClick={() => { if (draw?.stage === 'place') onFinishDraw(true); }}>
        {images.map((r) => {
          const fx = r.flipX ? -1 : 1, fy = r.flipY ? -1 : 1;
          return <image key={r.id} href={r.dataUrl} width={r.width} height={r.height} opacity={r.opacity} pointer-events="none"
            transform={`translate(${r.offset[0]} ${-r.offset[1]}) scale(${r.scale * fx} ${r.scale * fy}) translate(${-r.width / 2} ${-r.height / 2})`} />;
        })}
        <Grid frame={box} />
        <Guides view={view} bounds={bounds} layout={layout} />
        {floors.length > 0 && <PackagingOverlay floors={floors} />}
        {showBuilt && <BuiltOverlay view={view} />}
        {view === 'side' && <line x1={frame.x} x2={frame.x + frame.w} y1={0} y2={0} class="bp-ground" />}
        {view !== 'side' && <line x1={0} x2={0} y1={frame.y} y2={frame.y + frame.h} class="bp-axis" />}
        {curves.map((c) => surf[c.id] && <path key={`s${c.id}`} class="bp-surface" d={'M' + surf[c.id].map(([h, v]) => {
          const def = curveDef(c.id)!; const hh = def.kind === 'section' ? toPlane(view, h) : h;
          return `${hh.toFixed(4)},${(-v).toFixed(4)}`;
        }).join('L')} />)}
        {curves.map((c) => {
          const col = roleColor(c.id), dash = DASH[roleStyle(c.id)], on = selId === c.id, state = selId ? (on ? 'hl' : 'dim') : '';
          if (c.visible === false) return null;
          return <g key={c.id} class={`bp-role ${state}`} data-role={c.id}>
            {mirrored(c) && <path d={pathOf(c, true)} class="bp-halo mirror" />}
            {mirrored(c) && <path d={pathOf(c, true)} class="bp-curve mirror" stroke={col} stroke-dasharray={dash} />}
            <path d={pathOf(c, false)} class="bp-halo" />
            <path d={pathOf(c, false)} class="bp-curve" stroke={col} stroke-dasharray={dash} />
            <path d={pathOf(c, false)} class="bp-hit" onPointerDown={(e) => { if (draw?.stage === 'place') return; e.stopPropagation(); setSel(null); setHl(c.id); }} onDblClick={(e) => addAt(e, c)} />
            {c.points.map((p, i) => {
              const x = toPlane(view, p.h), y = -p.v, on = sel?.id === c.id && sel.i === i, r = unit * (on ? 5.5 : 4);
              return p.corner
                ? <rect key={i} x={x - r} y={y - r} width={2 * r} height={2 * r} class={`bp-handle ${on ? 'on' : ''}`} stroke={col} onPointerDown={(e) => startHandle(e, c.id, i)} />
                : <circle key={i} cx={x} cy={y} r={r} class={`bp-handle ${on ? 'on' : ''}`} stroke={col} onPointerDown={(e) => startHandle(e, c.id, i)} />;
            })}
          </g>;
        })}
        {draw && draw.pts.length > 0 && <g class="bp-drawing" pointer-events="none" data-testid="blueprint-drawing">
          <path class="bp-halo" d={'M' + draw.pts.map((p) => `${p.h},${-p.v}`).join('L')} />
          <path class="bp-draft" d={'M' + draw.pts.map((p) => `${p.h},${-p.v}`).join('L')} />
          {draw.pts.map((p, i) => <circle key={i} cx={p.h} cy={-p.v} r={unit * (i === 0 ? 5 : 3.5)} class={`bp-draft-pt ${i === 0 ? 'first' : ''}`} />)}
        </g>}
      </svg>
      {draw?.stage === 'place' && <p class="muted" role="status" data-testid="blueprint-draw-status">{draw.role ? `Drawing ${roleInfo(draw.role)?.label}. ` : ''}{draw.pts.length} point{draw.pts.length === 1 ? '' : 's'}. Click to place points; double-click or Enter to finish, Backspace removes the last point, Esc cancels.{drawMsg && <span class="warn-text"> {drawMsg}</span>}</p>}
      <div class="row-actions wrap">
        <button class={`btn small ${draw?.stage === 'place' ? 'on' : ''}`} data-testid="blueprint-draw-line" aria-pressed={draw?.stage === 'place'} title="Place points over the image or grid, then say what the line is"
          onClick={() => (draw ? onCancelDraw() : onStartDraw())}>{draw?.stage === 'place' ? 'Cancel drawing' : 'Draw line'}<Hint id="blueprint.draw" /></button>
        {draw?.stage === 'place' && <button class="btn small" data-testid="blueprint-draw-finish" disabled={draw.pts.length < 3} onClick={() => onFinishDraw()}>Finish line</button>}
        <button class="btn small" onClick={() => setVb(null)}>Reset view</button>
        {sideImg && (view === 'side' || view === 'top') && <button class={`btn small ${calib ? 'on' : ''}`} title="Click the front then the rear wheel centre in the image" onClick={() => setCalib(calib ? null : { id: sideImg.id, pts: [] })}>{calib ? `Click wheel centre ${calib.pts.length + 1} of 2…` : 'Calibrate by wheelbase'}</button>}
        {!images.length && <span class="muted">No {view} image: load one with Reference images.</span>}
      </div>
    </div>
  );
}

/** Plain 0.5 m grid (finer 0.1 m when zoomed in) so the editor works without any reference image. */
function Grid({ frame }: { frame: { x: number; y: number; w: number; h: number } }) {
  const step = frame.w < 2 ? 0.1 : 0.5, lines: preact.JSX.Element[] = [];
  const x0 = Math.floor(frame.x / step) * step, y0 = Math.floor(frame.y / step) * step;
  for (let x = x0; x <= frame.x + frame.w; x += step) lines.push(<line key={`x${x.toFixed(2)}`} x1={x} x2={x} y1={frame.y} y2={frame.y + frame.h} class={Math.abs(x % 1) < 1e-6 ? 'bp-grid major' : 'bp-grid'} />);
  for (let y = y0; y <= frame.y + frame.h; y += step) lines.push(<line key={`y${y.toFixed(2)}`} x1={frame.x} x2={frame.x + frame.w} y1={y} y2={y} class={Math.abs(y % 1) < 1e-6 ? 'bp-grid major' : 'bp-grid'} />);
  return <g pointer-events="none">{lines}</g>;
}

/** Dimension guides: ground line, wheel circles / axles, wheelbase and overall length / height / width. */
function Guides({ view, bounds, layout }: { view: ReferenceView; bounds: { yF: number; yR: number; xMax: number; zMax: number }; layout: { wheelbase: number; trackFront: number; trackRear: number; wheelRadiusFront: number; wheelRadiusRear: number } | undefined }) {
  if (!layout) return null;
  const wb = layout.wheelbase, mid = (bounds.yF + bounds.yR) / 2, rf = layout.wheelRadiusFront, rr = layout.wheelRadiusRear;
  // wheel centres sit at +-wheelbase/2 around the layout origin (see calibrationTargets)
  const label = (x: number, y: number, t: string) => <text x={x} y={y} class="bp-label" font-size={0.07}>{t}</text>;
  if (view === 'side') {
    const yF = -wb / 2, yR = wb / 2;
    return <g pointer-events="none" class="bp-guides">
      <circle cx={yF} cy={-rf} r={rf} /><circle cx={yR} cy={-rr} r={rr} />
      <line x1={yF} x2={yR} y1={-rf} y2={-rr} />
      {label(0, -rf - 0.04, `wheelbase ${wb.toFixed(2)} m`)}
      {label(bounds.yF, 0.12, `length ${(bounds.yR - bounds.yF).toFixed(2)} m`)}
      {label(mid, -bounds.zMax - 0.05, `height ${bounds.zMax.toFixed(2)} m`)}
    </g>;
  }
  if (view === 'top') {
    const wf = layout.trackFront / 2, wr = layout.trackRear / 2;
    return <g pointer-events="none" class="bp-guides">
      <rect x={-wf - 0.1} y={-(-wb / 2) - rf} width={0.2} height={2 * rf} /><rect x={wf - 0.1} y={wb / 2 - rf} width={0.2} height={2 * rf} />
      <rect x={-wr - 0.1} y={-(wb / 2) - rr} width={0.2} height={2 * rr} /><rect x={wr - 0.1} y={-(wb / 2) - rr} width={0.2} height={2 * rr} />
      {label(-bounds.xMax, -bounds.yF + 0.1, `width ${(2 * bounds.xMax).toFixed(2)} m`)}
    </g>;
  }
  const t = (view === 'front' ? layout.trackFront : layout.trackRear) / 2, r = view === 'front' ? rf : rr;
  return <g pointer-events="none" class="bp-guides">
    <rect x={-t - 0.12} y={-2 * r} width={0.24} height={2 * r} /><rect x={t - 0.12} y={-2 * r} width={0.24} height={2 * r} />
    <line x1={-bounds.xMax} x2={bounds.xMax} y1={0} y2={0} />
    {label(-bounds.xMax, -bounds.zMax - 0.05, `width ${(2 * bounds.xMax).toFixed(2)} m, height ${bounds.zMax.toFixed(2)} m`)}
  </g>;
}
