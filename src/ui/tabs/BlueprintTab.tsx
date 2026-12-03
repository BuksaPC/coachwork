import { calibrateAxis, referenceScales } from '../../core/reference-calibration';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ALL_BLUEPRINT_CURVES as BLUEPRINT_CURVES, autoTangent, blueprintBounds, canRemoveHandle, curveDef, insertHandle, moveHandle, removeHandle, sampleCurve, surfaceCurves, toggleCorner } from '../../body/blueprint';
import type { BlueprintCurve, BlueprintHandle, ReferenceImage, ReferenceView } from '../../core/design';
import { buildStore, designStore, notify, ui } from '../state/app';
import { PanelLinesBar } from './PanelLinesBar';
import { DASH, roleColor, roleInfo, roleStyle } from '../../body/blueprint-roles';
import { Hint, Legend, MissingLines, RoleBox, RolePicker, Swatch } from './BlueprintRoles';
import { addDrawnLine, allCurves, BLUEPRINT_TEMPLATES, deleteCurve, reassignRole, storedH, drawnRoles, startBlankKeepingParts, startFromTemplate, startFromBlank, packageFloors, clearBlueprint, fitDesign, patchBlueprint, patchCurve, setBlueprintEnabled, startFromBody, seedArchLines } from '../state/blueprint-ops';
import { useStore } from '../state/store';
import { targetsWithLength, updateReference } from '../reference/reference';
import { sampleLoop } from '../../body/blueprint-features';
import { BlueprintFidelity, BuiltOverlay } from './BlueprintFidelity';
import { FullShell, type FullLayout } from './BlueprintFull';
import { cachedGray, loadGray } from '../reference/image-data';
import { regionOutline, snapPlane, type Gray } from '../reference/image-trace';
import { guideIn, worldOf, type WorldLink } from '../reference/linked-views';
import { autoTrace, type TraceInput, type TraceResult } from '../state/blueprint-trace-ops';
import { BlueprintDrawingTools, DisagreePanel, PackagingOverlay, InferenceReport, ToolButtons } from './BlueprintDrawingTools';
import { useBlankBuild } from '../state/blueprint-blank';
import type { BlueprintSolveResult } from '../../body/blueprint-solve';
import { arcHandles, drawingMeasurement, lineHandles, mirrorHandles, setTangent, snapDrawingPoint, type DrawingSnapCandidate, type DrawingSnapResult } from '../../body/blueprint-draw';
import { disagreementsOf } from '../../body/blueprint-disagree';
import { session, sessionActions, setDraw, useSession, dragging, type DrawState } from '../state/blueprint-session';
import { curveSig, isFitStale, lineStyleOf, refitIfStale } from '../state/blueprint-ops';
import { humanizeIdentifier } from '../components/display-labels';
import { EntryChoice, GuidePanel, StartOver } from './BlueprintGuide';
import { cancelFit, runFit } from '../state/blueprint-fit-runner';
import { StencilBar } from './BlueprintStencil';
import { SetupGuideLines } from './BlueprintSetupGuides';
import { undrawnRoles, GUIDE_STEPS, nextOpenStep, roleTool } from '../../body/blueprint-guide';
import { setupGuides } from '../../body/blueprint-setup';

const VIEWS: { id: ReferenceView; label: string }[] = [{ id: 'side', label: 'Side' }, { id: 'top', label: 'Top' }, { id: 'front', label: 'Front' }, { id: 'rear', label: 'Rear' }];

/** A line being drawn: placing points, or placed and waiting for its role. `role` is set when drawing a specific role (Missing lines, legend). */
export type { DrawState };

/** Assisted tracing and linked-view state shared by every editor pane. */
export interface Assist { snap: boolean; precisionSnap: boolean; pick: boolean; setPick(b: boolean): void; link: WorldLink | null; active: boolean; fullscreen: boolean; onActivate(v: ReferenceView): void; traceView(v: ReferenceView): void; tangents: boolean; setTangents(b: boolean): void; markers: boolean; setMarkers(b: boolean): void }
/** Milliseconds the last fit took: live dragging refits no more often than every couple of fit times. */
let fitMs = 30;
/** Above this, a refit per pointer move makes the drag stutter: the drag only moves the handle and the fit runs on release. */
const LIVE_DRAG_MAX_MS = 350;
const liveOk = () => fitMs <= LIVE_DRAG_MAX_MS;

/** Plane coordinates of a curve handle for a view: sections store world x, the rear view looks along -x. */
const toPlane = (view: ReferenceView, h: number) => (view === 'rear' ? -h : h);
const fromPlane = (view: ReferenceView, h: number) => (view === 'rear' ? -h : h);

export function BlueprintTab() {
  const bp = useStore(designStore.state, (s) => s.design.body.blueprint);
  const values = useStore(designStore.state, (s) => s.design.body.values);
  const wheels = useStore(designStore.state, (s) => s.design.wheels);
  const refs = useStore(designStore.state, (s) => s.design.references) ?? [];
  const layout = useStore(buildStore, (s) => s.car?.body.layout);
  const view = useSession((s) => s.view);
  const setView = (v: ReferenceView) => session.patch({ view: v });
  const [sel, setSel] = useState<{ id: string; i: number } | null>(null);
  const [info, setInfo] = useState<string>('');
  const [inference, setInference] = useState<BlueprintSolveResult | null>(null);
  const [showBuilt, setShowBuilt] = useState(false);
  const [showPackaging, setShowPackaging] = useState(true);
  const [hl, setHl] = useState<string | null>(null);
  const draw = useSession((s) => s.draw);
  const stencilPts = useSession((s) => s.stencilPts);
  const [roleMsg, setRoleMsg] = useState('');
  const [snap, setSnap] = useState(true);
  const precisionSnap = useSession((s) => s.precisionSnap);
  const setPrecisionSnap = (on: boolean) => session.patch({ precisionSnap: on });
  const [pick, setPick] = useState(false);
  const [tangents, setTangents] = useState(false);
  const [markers, setMarkers] = useState(true);
  const [full, setFull] = useState(false);
  const [fullLayout, setFullLayout] = useState<FullLayout>('grid');
  const [busy, setBusy] = useState(false);
  const canUndo = useStore(designStore.state, (s) => s.canUndo), canRedo = useStore(designStore.state, (s) => s.canRedo);
  const template = useStore(designStore.state, (s) => s.design.body.template);
  const enabled = !!bp?.enabled;
  const selId = sel?.id ?? hl;
  const changeView = (v: ReferenceView) => {
    if (v === view) return;
    if (draw?.stage === 'place' && draw.pts.length) { setInfo('Finish the current line or press Esc to cancel it before switching views.'); return; }
    setView(v); setSel(null); setHl(null); setDraw(null); setPick(false); setRoleMsg('');
  };

  const doFit = (key?: string, quick = false) => {
    let msg = '';
    const t0 = performance.now();
    let report: BlueprintSolveResult | null = null;
    designStore.update((d) => {
      const r = fitDesign(d, quick);
      if (!quick) report = r.result;
      if (r.result) msg = `Fitted ${r.result.constrained} points, worst miss ${(r.result.residual * 1000).toFixed(1)} mm${r.result.fit.strength < 0.999 ? `; eased to ${Math.round(r.result.fit.strength * 100)}% to avoid folds` : ''}.${r.result.warnings.length ? ' ' + r.result.warnings.join(' ') : ''}${Object.keys(r.result.values).length ? ` Sliders set from the drawn lines: ${Object.keys(r.result.values).join(', ')}.` : ''}`;
      return r.design;
    }, key);
    const took = performance.now() - t0;
    if (quick) { fitMs = Math.max(5, took); if (!liveOk()) setInfo(`Live fit paused while dragging (a fit takes ${(took / 1000).toFixed(1)} s on this drawing). The body updates when you release the handle.`); }
    else { setInfo(msg); setInference(report); }
  };

  /** Explicit Fit: say so first, then let the browser paint before the (blocking) solve starts. */
  const fitNow = () => { setInfo('Fitting... this can take a few seconds.'); requestAnimationFrame(() => setTimeout(() => doFit(), 0)); };

  /** Auto-trace: silhouettes of the reference images become curves (one undo step, fitted too when Live fit is on). */
  const traceViews = async (only?: ReferenceView) => {
    if (!bp || busy) return;
    setBusy(true); setInfo('Tracing the images…');
    const inputs: Partial<Record<ReferenceView, TraceInput>> = {};
    for (const v of VIEWS) {
      if (only && v.id !== only) continue;
      const r = refs.find((x) => x.view === v.id && x.visible) ?? refs.find((x) => x.view === v.id);
      const gray = r && await loadGray(r);
      if (r && gray) inputs[v.id] = { ref: r, gray };
    }
    let res: TraceResult | null = null;
    designStore.update((d) => {
      res = autoTrace(d, inputs, layout, only);
      return res.traced.length && res.design.body.blueprint?.live !== false ? fitDesign(res.design).design : res.design;
    });
    const r = res as TraceResult | null;
    setBusy(false); setSel(null); setHl(null); setDraw(null);
    setInfo(r ? `${r.traced.length ? `Traced ${r.traced.map((id) => roleInfo(id)?.short ?? humanizeIdentifier(id)).join(', ')} from the images${designStore.design.body.blueprint?.live !== false ? '' : '; press Fit to apply'}.` : 'Nothing traced.'} ${r.notes.join(' ')}`.trim() : '');
  };

  /** Start drawing: any line (role picked afterwards) or one specific role (switches to its view). */
  const startDraw = (role?: string, tool?: 'line' | 'arc') => {
    const r = role ? roleInfo(role) : undefined;
    if (r) setView(r.views[0]);
    setSel(null); setHl(null); setRoleMsg(''); setInfo('');
    // free lines follow the Lines style: straight segments unless Smooth is chosen
    const t = tool ?? (lineStyleOf(designStore.design.body.blueprint) === 'straight' ? 'line' : undefined);
    setDraw({ stage: 'place', pts: [], role, ...(t ? { tool: t } : {}), ...(tool ? {} : { free: true }) });
  };
  const cancelDraw = () => { setDraw(null); setRoleMsg(''); };
  /** Guide: show a step (its view) and start drawing its first missing line. */
  const goStep = (i: number) => {
    const step = GUIDE_STEPS[Math.max(0, Math.min(GUIDE_STEPS.length - 1, i))];
    session.patch({ guideStep: GUIDE_STEPS.indexOf(step), guideOn: true });
    setSel(null); setHl(null); setRoleMsg(''); setPick(false); session.patch({ stencilPts: null });
    const next = undrawnRoles(step, drawnRoles(designStore.design.body.blueprint))[0];
    if (next && !step.optional) startDraw(next, roleTool(step, next)); else { setDraw(null); setView(step.view); }
  };
  /** Guide: after a line is stored, carry on with the step's next missing line, else the next step that still needs lines. */
  const afterDrawn = (roleId: string) => {
    const g = session.get();
    if (g.guideOn === false) return;
    const cur = GUIDE_STEPS[g.guideStep];
    if (!cur || !cur.roles.includes(roleId)) return;
    const drawn = drawnRoles(designStore.design.body.blueprint);
    const more = undrawnRoles(cur, drawn)[0];
    if (more && !cur.optional) { startDraw(more, roleTool(cur, more)); return; }
    let n = g.guideStep + 1;
    while (n < GUIDE_STEPS.length && !undrawnRoles(GUIDE_STEPS[n], drawn).length) n++;
    if (n < GUIDE_STEPS.length) goStep(n); else setDraw(null);
  };
  /** Guide: draw (or redraw) one role. */
  const drawRole = (role: string, step: typeof GUIDE_STEPS[number]) => { session.patch({ guideOn: true }); startDraw(role, roleTool(step, role)); };
  /** Gives the drawn points a role: stores the curve like an extracted one. */
  const assign = (roleId: string, replace: boolean, pts: BlueprintHandle[], dv: ReferenceView) => {
    let res: ReturnType<typeof addDrawnLine> | null = null;
    designStore.update((d) => { res = addDrawnLine(d, roleId, pts, dv, replace); return res.design; });
    const r = res as ReturnType<typeof addDrawnLine> | null;
    if (!r || r.error) { setRoleMsg(r?.error ?? 'Could not add the line.'); setDraw({ stage: 'assign', pts, role: undefined }); return; }
    setDraw(null); setRoleMsg(''); setHl(roleId); setSel(null);
    const auto = designStore.design.body.blueprint?.live !== false;
    setInfo(`${roleInfo(roleId)?.label} ${r.replaced ? 'replaced' : 'added'}. ${auto ? 'The car updates by itself.' : 'Press Fit to apply it.'}${roleInfo(roleId)?.store === 'panelLines' ? ' Then Apply panel lines.' : ''}`);
    afterDrawn(roleId);
  };
  const finishDraw = (dropLast = false, override?: BlueprintHandle[]) => {
    if (!draw || draw.stage !== 'place') return;
    // a double-click delivers two clicks: the second is not a new point
    let pts = override ?? (dropLast ? draw.pts.slice(0, -1) : draw.pts);
    const min = draw.tool === 'line' ? 2 : 3;
    if (pts.length < min) { setRoleMsg(draw.tool === 'arc' ? 'Click the start, a point on the arc and the end.' : `Place at least ${min} points, then double-click or press Enter.`); setDraw({ ...draw, pts }); return; }
    if (draw.tool === 'arc') pts = arcHandles(pts[0], pts[1], pts[2]);
    else if (draw.tool === 'line') pts = lineHandles(pts);
    setRoleMsg('');
    if (draw.role) assign(draw.role, true, pts, view); else setDraw({ stage: 'assign', pts });
  };
  // a layout effect: Enter right after the last click must see that click's points, not the previous render's
  useLayoutEffect(() => {
    if (!draw) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (draw.stage === 'place' && mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { setDraw({ ...draw, pts: draw.pts.slice(0, -1) }); e.preventDefault(); e.stopImmediatePropagation(); }
      else if (e.key === 'Escape') { cancelDraw(); e.preventDefault(); }
      else if (draw.stage === 'place' && e.key === 'Enter') { finishDraw(); e.preventDefault(); }
      else if (draw.stage === 'place' && e.key === 'Backspace') { setDraw({ ...draw, pts: draw.pts.slice(0, -1) }); e.preventDefault(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  /** Tool shortcuts: L straight line, A arc, T tangent grips, K conflict markers (not while typing in a field). */
  useEffect(() => {
    if (!bp) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if ((t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'l' || k === 'a') { if (draw?.tool === (k === 'l' ? 'line' : 'arc')) cancelDraw(); else startDraw(undefined, k === 'l' ? 'line' : 'arc'); }
      else if (k === 't') setTangents(!tangents);
      else if (k === 'k') setMarkers(!markers);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  useEffect(() => {
    if (!pick && !full) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || draw) return;
      if (pick) setPick(false); else setFull(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  /** Linked views: the selected handle (or the last placed point) as world coordinates. */
  const link = useMemo<WorldLink | null>(() => {
    if (draw?.stage === 'place' && draw.pts.length) { const p = draw.pts[draw.pts.length - 1]; return worldOf(view, p.h, p.v); }
    const c = sel && bp && allCurves(bp).find((x) => x.id === sel.id), p = c && sel && c.points[sel.i];
    return c && p ? worldOf(c.view, toPlane(c.view, p.h), p.v) : null;
  }, [bp, sel, draw, view]);
  const assist = (v: ReferenceView): Assist => ({ snap, precisionSnap, pick, setPick, link, active: v === view, fullscreen: full, tangents, setTangents, markers, setMarkers, onActivate: changeView, traceView: (x) => { void traceViews(x); } });
  /** Legend / checklist click: select a drawn line (switching view) or start drawing an undrawn role. */
  const pickRole = (id: string) => {
    const r = roleInfo(id);
    if (!r || !bp) return;
    if (allCurves(bp).some((c) => c.id === id)) { setView(r.views[0]); setSel(null); setHl(id); setDraw(null); setRoleMsg(''); }
    else startDraw(id);
  };
  /** Select a curve from the disagreement list (switching to its view). */
  const pickCurve = (id: string, v: ReferenceView) => { setView(v); setSel(null); setHl(id); setDraw(null); setRoleMsg(''); };
  const reassign = (to: string, replace: boolean) => {
    if (!selId) return;
    let res: ReturnType<typeof reassignRole> | null = null;
    designStore.update((d) => { res = reassignRole(d, selId, to, replace); return res.design; });
    const r = res as ReturnType<typeof reassignRole> | null;
    if (r?.error) { setRoleMsg(r.error); return; }
    setRoleMsg(''); setSel(null); setHl(to);
    setInfo(`Line is now ${roleInfo(to)?.label}.${designStore.design.body.blueprint?.live === false ? ' Press Fit to apply it.' : ''}`);
  };

  // while the guide builds a car, the top / front / rear canvases show the body built so far as a faint ghost to draw against
  const blankMode = useBlankBuild();
  const renderEditor = (v: ReferenceView) => (
    <Editor key={v} view={v} sel={sel} setSel={setSel} onFit={(k, q) => doFit(k ?? 'bp:live', q)} layout={layout} refs={refs} values={values} wheels={wheels} showBuilt={showBuilt || (session.get().guideOn === true && v !== 'side' && blankMode !== 'wheels')} showPackaging={showPackaging}
      selId={selId} setHl={setHl} draw={draw} setDraw={setDraw} onStartDraw={(tool) => startDraw(undefined, tool)} onFinishDraw={finishDraw} onCancelDraw={cancelDraw} drawMsg={draw?.stage === 'place' && v === view ? roleMsg : ''} assist={assist(v)} />
  );

  /** Automatic update: any edit of a line (drawing, dragging, deleting, undo, hiding) that leaves the fit stale refits the car after a short pause. */
  const legacySig = useRef<string | undefined>(undefined);
  const failedSig = useRef('');
  const inflight = useRef('');
  useEffect(() => {
    const b0 = designStore.design.body.blueprint;
    if (b0?.fit && b0.fit.sig === undefined) legacySig.current = curveSig(b0);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      if (dragging.active) { timer = setTimeout(run, 300); return; }
      const d = designStore.design, b = d.body.blueprint;
      if (!b || !isFitStale(d, legacySig.current) || failedSig.current === curveSig(b)) return;
      const sig = curveSig(b), t0 = performance.now();
      inflight.current = sig;
      session.patch({ fitting: true });
      runFit(d).then((r) => {
        if (r === 'cancelled') return;
        inflight.current = '';
        session.patch({ fitting: false });
        // the fit solves the body, wheel inference and cuts: take them over only when the lines are still the ones it solved
        designStore.amend((cur) => cur.body.blueprint && curveSig(cur.body.blueprint) === sig ? { ...cur, wheels: r.design.wheels, body: r.design.body } : cur);
        if (r.result) {
          setInfo(`The car follows your lines (${Math.round(performance.now() - t0)} ms). Worst miss ${(r.result.residual * 1000).toFixed(1)} mm${r.result.fit.strength < 0.999 ? `; eased to ${Math.round(r.result.fit.strength * 100)}% to avoid folds` : ''}.${r.result.warnings.length ? ' ' + r.result.warnings.join(' ') : ''}`);
          setInference(r.result);
        }
      }).catch((e) => {
        inflight.current = ''; session.patch({ fitting: false });
        failedSig.current = sig;
        setInfo(`Could not update the car from these lines: ${e instanceof Error ? e.message : String(e)}`);
      });
    };
    const schedule = () => {
      clearTimeout(timer);
      const d = designStore.design;
      // a newer edit makes the fit in flight pointless: stop it and start again after the pause
      if (inflight.current && d.body.blueprint && curveSig(d.body.blueprint) !== inflight.current) { cancelFit(); inflight.current = ''; session.patch({ fitting: false }); }
      if (!inflight.current && isFitStale(d, legacySig.current)) timer = setTimeout(() => requestAnimationFrame(run), 350);
    };
    const off = designStore.state.subscribe(schedule);
    schedule();
    return () => { off(); clearTimeout(timer); cancelFit(); session.patch({ fitting: false }); };
  }, []);
  useEffect(() => {
    sessionActions.finishDraw = finishDraw; sessionActions.cancelDraw = cancelDraw;
    return () => { delete sessionActions.finishDraw; delete sessionActions.cancelDraw; };
  });

  /** Entry choices. Blank keeps fixtures and wheels; undo restores everything. */
  const startBlank = () => {
    designStore.update(startBlankKeepingParts);
    setSel(null); setHl(null); setDraw(null); setPick(false); setInfo('');
    session.patch({ guideOn: true, guideStep: 0, view: 'side', viewerDraw: true });
    goStep(0);
  };
  const editCurrent = () => {
    setInfo('Measuring the current car…'); setBusy(true);
    requestAnimationFrame(() => setTimeout(() => {
      designStore.update((d) => setBlueprintEnabled(d, true));
      setBusy(false); setSel(null); setHl(null); setDraw(null);
      session.patch({ guideOn: false, view: 'side' });
      setInfo('Your car is now lines. Drag any handle: the car follows.');
    }, 0));
  };
  const guideOn = session.get().guideOn ?? (!!bp && bp.curves.length === 0);
  const guideStep = useSession((s) => s.guideStep);
  useSession((s) => s.guideOn);
  const viewerDraw = useSession((s) => s.viewerDraw);
  const fitting = useSession((s) => s.fitting);
  const auto = bp?.live !== false;

  return (
    <div class="stack bp-simple" data-testid="blueprint-tab">
      {!bp && <EntryChoice onBlank={startBlank} onCurrent={editCurrent} busy={busy} />}
      {!bp && info && <p class="muted" role="status">{info}</p>}
      {bp && !enabled && <div class="selected-box stack" data-testid="bp-off">
        <span>Blueprint lines are off: the body is built from the sliders, and your lines are ignored.</span>
        <button class="btn primary small" onClick={() => designStore.update((d) => setBlueprintEnabled(d, true))}>Turn the lines on</button>
      </div>}

      {bp && <>
        {guideOn
          ? <GuidePanel bp={bp} step={guideStep} drawingRole={draw?.role} onGo={goStep} onDrawRole={drawRole} onClose={() => session.patch({ guideOn: false })} onSetupNext={() => { designStore.update((d) => seedArchLines(d)); goStep(1); }} onReseed={() => designStore.update((d) => seedArchLines(d, true))} />
          : <div class="row-actions wrap"><button class="btn small" data-testid="guide-open" onClick={() => goStep(nextOpenStep(drawnRoles(bp), 0, false) < 0 ? 0 : nextOpenStep(drawnRoles(bp), 0, false))}>Step-by-step guide</button><button class="btn small" data-testid="guide-proportions" title="Wheelbase, tyre size, tracks, length and height" onClick={() => goStep(0)}>Proportions</button></div>}
        <div class="mode-seg" role="tablist" aria-label="Blueprint view">
          {VIEWS.map((v) => <button role="tab" aria-selected={view === v.id} class={view === v.id ? 'on' : ''} onClick={() => changeView(v.id)}>{v.label}</button>)}
        </div>
        <div class="row-actions wrap bp-status">
          <span class="muted mono" data-testid="blueprint-strength">{fitting ? <><span class="spinner" aria-hidden="true" /> updating…</> : bp.fit ? `${auto ? 'Auto-fit' : 'Fit'} ${Math.round(bp.fit.strength * 100)}%` : 'Not fitted yet'}</span>
          <label class="check" title="Draw the line directly on the 3D car: the viewer switches to a flat orthographic view of this side"><input type="checkbox" data-testid="bp-viewer-draw-toggle" checked={viewerDraw} onChange={(e) => session.patch({ viewerDraw: e.currentTarget.checked })} />Draw in the 3D viewer</label>
          <button class="btn small" data-testid="full-undo-inline" disabled={!canUndo} onClick={() => designStore.undo()} title={canUndo ? 'Undo (Ctrl+Z)' : 'Nothing to undo yet'}>Undo</button>
          <button class="btn small" disabled={!canRedo} onClick={() => designStore.redo()} title={canRedo ? 'Redo (Ctrl+Shift+Z)' : 'Nothing to redo: undo something first'}>Redo</button>
        </div>
        <FitInfo info={info} />
        {!full && renderEditor(view)}
        {draw?.stage === 'assign' && <RolePicker view={view} bp={bp} points={draw.pts.length} error={roleMsg}
          onPick={(id, replace) => assign(id, replace, draw.pts, view)} onCancel={cancelDraw} />}
        {selId && !draw && <RoleBox bp={bp} selId={selId} error={roleMsg} onReassign={reassign}
          onDelete={() => { designStore.update((d) => deleteCurve(d, selId)); setSel(null); setHl(null); setRoleMsg(''); }} />}
        <Handle sel={sel} setSel={setSel} onFit={() => undefined} />
        <StencilBar view={view} />
        <details class="bp-more" data-testid="blueprint-more">
          <summary>More tools</summary>
          <div class="stack">
            <div class="row-actions wrap">
              <button class="btn primary small" data-testid="blueprint-fit" title="Fit the body control cage to the curves now" onClick={fitNow}>Fit now<Hint id="blueprint.fit" /></button>
              <label class="check"><input type="checkbox" data-testid="blueprint-live" checked={auto} onChange={(e) => designStore.update((d) => (fitMs = 30, patchBlueprint(d, { live: e.currentTarget.checked })))} />Update the car automatically<Hint id="blueprint.live" /></label>
              <label class="check"><input type="checkbox" data-testid="blueprint-snap" checked={snap} onChange={(e) => setSnap(e.currentTarget.checked)} />Snap to image lines<Hint id="blueprint.snap" /></label>
              <label class="check"><input type="checkbox" data-testid="blueprint-precision-snap" checked={precisionSnap} onChange={(e) => setPrecisionSnap(e.currentTarget.checked)} />Snap to grid, guides and points<Hint id="blueprint.precisionSnap" /></label>
            </div>
            <div class="row-actions wrap">
              <label class="check"><input type="checkbox" checked={showPackaging} onChange={e => setShowPackaging(e.currentTarget.checked)} />Show packaging limits<Hint id="blueprint.packaging" /></label>
              <label class="check"><input type="checkbox" data-testid="blueprint-show-built" checked={showBuilt} onChange={(e) => setShowBuilt(e.currentTarget.checked)} />Show the built car's lines<Hint id="blueprint.overlay" /></label>
            </div>
            <div class="row-actions wrap">
              <button class="btn small" data-testid="blueprint-autotrace" disabled={busy || !refs.length} title="Trace the car's outer outline from the reference images into curves" onClick={() => void traceViews()}>Auto-trace from images<Hint id="blueprint.autotrace" /></button>
              <button class="btn small" data-testid="blueprint-fullscreen" title="Open the four views large, side by side" onClick={() => setFull(true)}>Full-screen editor<Hint id="blueprint.fullscreen" /></button>
              <button class="btn small" onClick={() => ui.patch({ referenceOpen: !ui.get().referenceOpen })}>Reference images…</button>
            </div>
            <CalibrationGuide refs={refs} view={view} />
            <div class="mode-seg" role="radiogroup" aria-label="Body driven by">
              <button role="radio" aria-checked={!enabled} class={!enabled ? 'on' : ''} onClick={() => designStore.update((d) => setBlueprintEnabled(d, false))}>Sliders / Sculpt</button>
              <button role="radio" aria-checked={enabled} class={enabled ? 'on' : ''} onClick={() => { designStore.update((d) => setBlueprintEnabled(d, true)); }}>Blueprint curves</button>
            </div>
            <BlueprintDrawingTools onPick={pickCurve} />
            <Legend bp={bp} view={view} selId={selId} onPick={pickRole} />
            <MissingLines bp={bp} template={template} onDraw={(id) => startDraw(id)} />
            <CurveList view={view} selId={selId} select={(id) => { setSel(null); setHl(id); setRoleMsg(''); }} />
            <label class="check"><input type="checkbox" checked={bp.inferGlobals !== false} onChange={e => designStore.update(d => patchBlueprint(d, { inferGlobals: e.currentTarget.checked }))} />Infer body sliders before Fit<Hint id="blueprint.inferGlobals" /></label>
            <div data-testid="blueprint-checks">
              <InferenceReport result={bp.fit === inference?.fit ? inference : null} />
              <BlueprintFidelity />
            </div>
            <PanelLinesBar />
            <StartOver onBlank={startBlank} onCurrent={() => { designStore.update((d) => startFromBody(d)); setSel(null); setInfo('Curves measured from the current body.'); }}
              onTemplate={(id) => { designStore.update((d) => startFromTemplate(d, id)); setSel(null); setInfo(`${BLUEPRINT_TEMPLATES.find((t) => t.id === id)?.label} curves loaded and fitted.`); }} />
            <button class="btn small" onClick={() => { designStore.update((d) => clearBlueprint(d)); setSel(null); session.patch({ guideOn: null, guideStep: 0 }); }}>Remove blueprint</button>
          </div>
        </details>
      </>}
      {full && bp && <FullShell layout={fullLayout}
        toolbar={<>
          <strong>Blueprint editor</strong>
          <button class="btn primary" data-testid="full-fit" onClick={fitNow}>Fit</button>
          <label class="check"><input type="checkbox" checked={bp.live !== false} onChange={(e) => designStore.update((d) => (fitMs = 30, patchBlueprint(d, { live: e.currentTarget.checked })))} />Live fit</label>
          <label class="check"><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.currentTarget.checked)} />Snap<Hint id="blueprint.snap" /></label>
          <label class="check"><input type="checkbox" checked={precisionSnap} onChange={(e) => setPrecisionSnap(e.currentTarget.checked)} />Grid / point snap<Hint id="blueprint.precisionSnap" /></label>
          <label class="check"><input type="checkbox" checked={showBuilt} onChange={(e) => setShowBuilt(e.currentTarget.checked)} />Built car</label>
          <button class="btn" data-testid="full-undo" disabled={!canUndo} onClick={() => designStore.undo()} title="Undo the last curve edit (Ctrl+Z)">Undo</button>
          <button class="btn" data-testid="full-redo" disabled={!canRedo} onClick={() => designStore.redo()} title={canRedo ? 'Redo (Ctrl+Shift+Z)' : 'Nothing to redo: undo something first'}>Redo</button>
          <button class="btn" disabled={busy || !refs.length} onClick={() => void traceViews()}>Auto-trace all</button>
          <button class={`btn ${draw?.stage === 'place' && (!draw.tool || draw.free) ? 'on' : ''}`} data-testid="full-draw-line" aria-pressed={draw?.stage === 'place' && (!draw.tool || !!draw.free)} title="Free line: click points in the highlighted view, then Finish (or double-click / Enter) and say what the line is" onClick={() => (draw ? cancelDraw() : startDraw())}>{draw?.stage === 'place' ? 'Cancel drawing' : 'Draw line'}<Hint id="blueprint.draw" /></button>
          {draw?.stage === 'place' && <button class="btn" data-testid="full-draw-finish" disabled={draw.pts.length < (draw.tool === 'line' ? 2 : 3)} title={draw.pts.length < (draw.tool === 'line' ? 2 : 3) ? `Place at least ${draw.tool === 'line' ? 2 : 3} points first` : 'Finish this line (or press Enter)'} onClick={() => finishDraw()}>Finish line</button>}
          <ToolButtons draw={draw} tangents={tangents} markers={markers} onTool={(t) => (draw?.tool === t ? cancelDraw() : startDraw(undefined, t))} setTangents={setTangents} setMarkers={setMarkers} testPrefix="full-" />
          <button class={`btn ${pick ? 'on' : ''}`} aria-pressed={pick} data-testid="full-pick" onClick={() => setPick(!pick)}>Click inside<Hint id="blueprint.clickInside" /></button>
          <select aria-label="Layout" value={fullLayout} onChange={(e) => setFullLayout(e.currentTarget.value as FullLayout)}><option value="grid">2 x 2</option><option value="row">Four across</option></select>
          <span class="muted mono">{bp.fit ? `Fit ${Math.round(bp.fit.strength * 100)}%` : 'Not fitted'}</span>
          <button class="btn" data-testid="full-close" onClick={() => setFull(false)}>Close (Esc)</button>
        </>}
        panes={VIEWS.map((v) => renderEditor(v.id))}
        footer={<>
          <FitInfo info={info} testid="full-info" />
          <DisagreePanel onPick={pickCurve} compact />
          {draw?.stage === 'assign' && <RolePicker view={view} bp={bp} points={draw.pts.length} error={roleMsg} onPick={(id, replace) => assign(id, replace, draw.pts, view)} onCancel={cancelDraw} />}
          {selId && !draw && <RoleBox bp={bp} selId={selId} error={roleMsg} onReassign={reassign} onDelete={() => { designStore.update((d) => deleteCurve(d, selId)); setSel(null); setHl(null); setRoleMsg(''); }} />}
          <Handle sel={sel} setSel={setSel} onFit={() => undefined} />
        </>} />}
    </div>
  );
}

/** Fit / trace status: a one-line headline, with the long list of relaxations and slider changes folded away. */
function FitInfo({ info, testid = 'blueprint-info' }: { info: string; testid?: string }) {
  if (!info) return null;
  const parts = info.split(/(?<=\.)\s+(?=[A-Z])/);
  const kept = parts.filter((x) => /^Kept clean:/.test(x));
  const sliders = parts.filter((x) => /^Sliders set from the drawn lines/.test(x));
  const rest = parts.filter((x) => !kept.includes(x) && !sliders.includes(x));
  const miss = /worst miss ([\d.]+) mm/.exec(info);
  const large = miss && +miss[1] > 50;
  // a fit result reads as one short sentence; the numbers and every relaxed area stay in the folded notes
  const fitted = /^The car follows your lines/.test(rest[0] ?? '') && !!miss;
  const head = fitted ? `The car follows your lines (worst miss ${Math.round(+miss![1])} mm).` : rest.slice(0, 2).join(' ');
  const more = [...rest.slice(fitted ? 2 : 2), ...kept, ...sliders];
  return <div class="stack" data-testid={testid} role="status">
    <p class={/held at (the|its) limit|held at the lowest height/.test(info) || large ? 'warn-text' : 'muted'}>{head}{kept.length > 0 ? ` ${kept.length} area${kept.length === 1 ? ' was' : 's were'} smoothed to keep the body clean.` : ''}</p>
    {large && <p class="warn-text">The body is more than 5 cm from your lines somewhere: it gave way to stay smooth. Fewer, smoother points fit best, and every view should draw the same car.</p>}
    {more.length > 0 && <details class="bp-more"><summary>{more.length} detail{more.length === 1 ? '' : 's'}: what was smoothed or limited</summary><ul>{more.map((x, i) => <li key={i} class="muted">{x}</li>)}</ul></details>}
  </div>;
}

/** Tells the user which reference images still have their default (uncalibrated) scale: the fit trusts the picture's size. */
function CalibrationGuide({ refs, view }: { refs: ReferenceImage[]; view: ReferenceView }) {
  if (!refs.length) return <p class="muted" data-testid="blueprint-guide">Next: Reference images... to load a side, front, rear and top picture (optional: you can also draw on the grid).</p>;
  const todo = VIEWS.filter((v) => refs.some((r) => r.view === v.id) && !refs.filter((r) => r.view === v.id).some((r) => (r.dimensions?.length ?? 0) > 0 || r.scaleX !== undefined));
  const side = refs.find((r) => r.view === 'side' && (r.dimensions?.length ?? 0) > 0);
  if (!todo.length) return null;
  return <div class="stack selected-box" data-testid="blueprint-guide">
    <strong>Calibrate before tracing: {todo.map((v) => v.label).join(', ')}</strong>
    <span class="muted">Each picture comes in at a default size. Pick the view tab, then Calibrate (below the drawing): click the two wheel centres. Front/rear use the track, side the wheelbase. Top views without visible wheels: calibrate Side first, then Match scale to Side.</span>
    {view === 'top' && !!side && todo.some((v) => v.id === 'top') && <span class="muted">Side is calibrated: use Match scale to Side on the Top view.</span>}
  </div>;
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
  const set = (n: BlueprintCurve, key?: string) => { designStore.update((d) => patchCurve(d, n), key); };
  const before = sel.i > 0 ? drawingMeasurement(p, c.points[sel.i - 1]) : null;
  const after = sel.i + 1 < c.points.length ? drawingMeasurement(c.points[sel.i + 1], p) : null;
  return (
    <div class="stack selected-box" data-testid="blueprint-handle">
      <div class="row-actions wrap">
        <strong>{curveDef(c.id)?.label ?? humanizeIdentifier(c.id)} #{sel.i + 1}</strong>
        <button class={`btn small ${p.corner ? 'on' : ''}`} aria-pressed={!!p.corner} onClick={() => { set(toggleCorner(c, sel.i)); onFit(); }}>{p.corner ? 'Corner' : 'Smooth'}<Hint id="blueprint.corner" /></button>
        <button class={`btn small ${p.t ? 'on' : ''}`} aria-pressed={!!p.t} data-testid="bp-tangent-toggle" title="Custom tangent: drag its grips (T shows them); press again for the automatic tangent" onClick={() => { set(setTangent(c, sel.i, p.t ? null : autoTangent(c.points, sel.i))); onFit(); }}>{p.t ? 'Tangent: custom (reset)' : 'Tangent: auto'}<Hint id="blueprint.tangent" /></button>
        <button class="btn small" disabled={!canRemoveHandle(c, sel.i)} title={canRemoveHandle(c, sel.i) ? 'Delete this point (Delete or right-click)' : 'Open-line endpoints and the last three points are required'} onClick={() => { set(removeHandle(c, sel.i)); setSel(null); onFit(); designStore.endCoalesce(); }}>Delete</button>
      </div>
      <div class="row-actions">
        {(['h', 'v'] as const).map((k) => <label class="field" key={k}><span>{k === 'h' ? 'Horizontal' : 'Vertical'} (mm)</span>
          <input class="numeric mono" type="number" step={5} value={Math.round(p[k] * 1000)} onChange={(e) => { const n=e.currentTarget.valueAsNumber; if(Number.isFinite(n)){const v = n / 1000; set(moveHandle(c, sel.i, k === 'h' ? v : p.h, k === 'v' ? v : p.v), `bp:field:${c.id}:${sel.i}:${k}`); onFit();} }} onBlur={() => designStore.endCoalesce()} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>)}
      </div>
      <span class="muted mono" data-testid="blueprint-handle-readout">{before?.lengthMm !== undefined ? `Previous ${before.lengthMm} mm at ${before.angleDeg}°` : 'Start point'}{after?.lengthMm !== undefined ? ` · Next ${after.lengthMm} mm at ${after.angleDeg}°` : ' · End point'}</span>
    </div>
  );
}

const GLASS_ROLES = new Set(['wsSide', 'rwSide', 'dloF', 'dloR', 'dloQ']);
let capNoted = false;
/** Height of the drawn roofline (the 'top' line) at a position along the car, or null without one or outside it. */
export function roofHeightAt(bp: import('../../core/design').BodyBlueprint | undefined, h: number): number | null {
  const top = bp?.curves.find((c) => c.id === 'top');
  if (!top) return null;
  const s = sampleCurve(top.points, 30);
  for (let i = 1; i < s.length; i++) if ((s[i - 1][0] - h) * (s[i][0] - h) <= 0 && s[i][0] !== s[i - 1][0]) return s[i - 1][1] + ((s[i][1] - s[i - 1][1]) * (h - s[i - 1][0])) / (s[i][0] - s[i - 1][0]);
  return null;
}

interface EditorProps { view: ReferenceView; assist: Assist; sel: { id: string; i: number } | null; setSel(s: { id: string; i: number } | null): void; onFit(key?: string, quick?: boolean): void; layout: unknown; refs: ReferenceImage[]; values: unknown; wheels: unknown; showBuilt?: boolean; showPackaging?: boolean; selId: string | null; setHl(id: string | null): void; draw: DrawState | null; setDraw(d: DrawState | null): void; onStartDraw(tool?: 'line' | 'arc'): void; onFinishDraw(dropLast?: boolean, pts?: BlueprintHandle[]): void; onCancelDraw(): void; drawMsg: string }

function Editor({ view, assist, sel, setSel, onFit, refs, values, wheels, showBuilt, showPackaging, selId, setHl, draw: drawAll, setDraw, onStartDraw, onFinishDraw, onCancelDraw, drawMsg }: EditorProps) {
  const draw = assist.active ? drawAll : null;
  const stencilPts = useSession((st) => st.stencilPts);
  const bp = useStore(designStore.state, (s) => s.design.body.blueprint)!;
  const svg = useRef<SVGSVGElement>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const design = useStore(designStore.state, s => s.design);
  const blank = useBlankBuild();
  // a blank build has no body yet, so no engine / head-room limits to show until one is fitted
  const floors = useMemo(() => showPackaging && blank !== 'wheels' && view === 'side' ? packageFloors(design) : [], [design, showPackaging, view, blank]);
  const layout = useStore(buildStore, (s) => s.car?.body.layout);
  const setupOn = useSession((st) => st.guideOn) === true;
  const bounds = useMemo(() => blueprintBounds(designStore.design), [values, wheels]);
  const surf = useMemo(() => surfaceCurves(designStore.design), [values, wheels, bp.fit, bp.enabled, bp.curves.length]);
  // The view frames the car and every drawn line with a margin, and takes the aspect ratio of the box so it fills it.
  const [aspect, setAspect] = useState(1.5);
  useEffect(() => {
    const el = svg.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => { const r = el.getBoundingClientRect(); if (r.width > 20 && r.height > 20) setAspect(Math.round((r.width / r.height) * 100) / 100); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const extent = useMemo(() => {
    // outer extent of the drawn handles in this view, quantised to 0.25 m so dragging a handle does not make the view jump
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const c of allCurves(bp)) if (c.view === view) for (const p of c.points) {
      const x = toPlane(view, p.h) * 1, y = -p.v;
      x0 = Math.min(x0, x, view !== 'side' ? -x : x); x1 = Math.max(x1, x, view !== 'side' ? -x : x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const q = (n: number, up: boolean) => (up ? Math.ceil(n / 0.25) : Math.floor(n / 0.25)) * 0.25;
    return Number.isFinite(x0) ? { x0: q(x0, false), x1: q(x1, true), y0: q(y0, false), y1: q(y1, true) } : null;
  }, [bp.curves, bp.panelLines, view]);
  const frame = useMemo(() => {
    let x0: number, x1: number, y0: number, y1: number;
    if (view === 'side') { x0 = bounds.yF; x1 = bounds.yR; y0 = -bounds.zMax; y1 = 0; }
    else if (view === 'top') { x0 = -bounds.xMax; x1 = bounds.xMax; y0 = -bounds.yR; y1 = -bounds.yF; }
    else { x0 = -bounds.xMax; x1 = bounds.xMax; y0 = -bounds.zMax; y1 = 0; }
    if (extent) { x0 = Math.min(x0, extent.x0); x1 = Math.max(x1, extent.x1); y0 = Math.min(y0, extent.y0); y1 = Math.max(y1, extent.y1); }
    const m = 0.08 * Math.max(x1 - x0, (y1 - y0) * aspect);
    x0 -= m; x1 += m; y0 -= m; y1 += m;
    let w = x1 - x0, h = y1 - y0;
    if (w / h < aspect) { const nw = h * aspect; x0 -= (nw - w) / 2; w = nw; } else { const nh = w / aspect; y0 -= (nh - h) / 2; h = nh; }
    return { x: x0, y: y0, w, h };
  }, [view, bounds, extent, aspect]);
  const [vb, setVb] = useState<{ view: ReferenceView; x: number; y: number; w: number; h: number } | null>(null);
  const box = vb && vb.view === view ? vb : { view, ...frame };
  const drag = useRef<{ kind: 'handle'; id: string; i: number; last: number } | { kind: 'tangent'; id: string; i: number; sign: 1 | -1; last: number } | { kind: 'pan'; x: number; y: number } | null>(null);
  const [calib, setCalib] = useState<{ id: string; pts: { x: number; y: number }[] } | null>(null);
  const images = refs.filter((r) => r.view === view && r.visible);
  const unit = box.w / 600;
  const ref0 = images[0];
  const [gray, setGray] = useState<Gray | null>(null);
  const [preview, setPreview] = useState<(DrawingSnapResult & { x: number; y: number }) | null>(null);
  useEffect(() => {
    let on = true;
    setGray(ref0 ? cachedGray(ref0) ?? null : null);
    if (ref0) void loadGray(ref0).then((g) => { if (on) setGray(g); });
    return () => { on = false; };
  }, [ref0?.id, ref0?.dataUrl.length]);
  const setup = useMemo(() => setupGuides(design), [design]);
  const snapCandidates = useMemo(() => {
    const out: DrawingSnapCandidate[] = allCurves(bp).filter((c) => c.view === view).flatMap((c) => c.points.map((p, i) => ({ h: toPlane(view, p.h), v: p.v, kind: 'point' as const, label: `${roleInfo(c.id)?.short ?? humanizeIdentifier(c.id)} #${i + 1}` })));
    if (view === 'side') out.push({ h: setup.wheelF.h, v: setup.wheelF.r, kind: 'anchor', label: 'front wheel centre' }, { h: setup.wheelR.h, v: setup.wheelR.r, kind: 'anchor', label: 'rear wheel centre' });
    return out;
  }, [bp.curves, bp.panelLines, view, setup]);
  /** Image line first, then existing points / wheel centres / axes / Shift-15-degree / 10 mm grid. Alt bypasses all. */
  const snapQ = (q: { x: number; y: number }, e: { altKey: boolean; shiftKey?: boolean }, previous?: BlueprintHandle, exclude?: { id: string; i: number }): DrawingSnapResult & { x: number; y: number } => {
    const raw = { h: q.x, v: -q.y };
    if (e.altKey || !svg.current) return { point: raw, x: raw.h, y: -raw.v, kind: null };
    const rc = svg.current.getBoundingClientRect(), k = Math.max(box.w / Math.max(1, rc.width), box.h / Math.max(1, rc.height)), radius = 12 * k;
    if (assist.snap && gray && ref0) {
      const s = snapPlane(gray, ref0, raw, radius);
      if (s) return { point: s, x: s.h, y: -s.v, kind: 'anchor', label: 'image line' };
    }
    if (!assist.precisionSnap) return { point: raw, x: raw.h, y: -raw.v, kind: null };
    const candidates = exclude ? snapCandidates.filter((p) => p.label !== `${roleInfo(exclude.id)?.short ?? humanizeIdentifier(exclude.id)} #${exclude.i + 1}`) : snapCandidates;
    const r = snapDrawingPoint(raw, { previous, candidates, radius, grid: 0.01, axes: view === 'side' ? { v: [0] } : { h: [0], v: view === 'top' ? [] : [0] }, angleSnap: !!e.shiftKey, angleStepDeg: 15 });
    return { ...r, x: r.point.h, y: -r.point.v };
  };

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
      if (!cur) return d;
      // glass lines stay under the roof line: a window dragged above it would be a hole in the air
      const cap = GLASS_ROLES.has(c.id) ? roofHeightAt(d.body.blueprint, h) : null;
      const v = cap !== null && pl.v > cap - 0.01 ? cap - 0.01 : pl.v;
      if (v !== pl.v && !capNoted) { capNoted = true; notify('Glass stays under the roofline: raise the roofline first.'); }
      return patchCurve(d, moveHandle(cur, i, h, v));
    }, `bp:drag:${c.id}:${i}`);
    if (bp.live !== false && commit) onFit(`bp:drag:${c.id}:${i}`, true);
  };

  const down = (e: PointerEvent) => {
    if (!assist.active) { if (drawAll) return; assist.onActivate(view); }
    const q = toSvg(e);
    const sp = session.get().stencilPts;
    if (sp && assist.active) {
      // stencil calibration: two clicks on features of known real distance
      e.preventDefault();
      const pl = planeOf(q);
      session.patch({ stencilPts: sp.length >= 2 ? [{ h: pl.h, v: pl.v }] : [...sp, { h: pl.h, v: pl.v }] });
      return;
    }
    if (calib) {
      const r = refs.find((x) => x.id === calib.id);
      if (!r) return;
      const pl = planeOf(q), fx = r.flipX ? -1 : 1, fy = r.flipY ? -1 : 1;
      const px = r.width / 2 + (pl.h - r.offset[0]) / (referenceScales(r).x * fx), py = r.height / 2 + (r.offset[1] - pl.v) / (referenceScales(r).y * fy);
      const pts = [...calib.pts, { x: px, y: py }];
      if (pts.length < 2) { setCalib({ ...calib, pts }); return; }
      if (!layout) { notify('Waiting for the car to build.', 'error'); setCalib(null); return; }
      const t = targetsWithLength(r.view, layout, r.view === 'front' ? layout.trackFront : r.view === 'rear' ? layout.trackRear : layout.wheelbase);
      const c = calibrateAxis(r, { a: pts[0], b: pts[1], axis: r.view === 'top' ? 'y' : 'x',
        kind: r.view === 'side' || r.view === 'top' ? 'wheelbase' : 'track', metres: t.length }, r.view === 'top' ? t.a.v : t.a.h);
      if (!c) notify('Click two different points.', 'error');
      else {
        // keep the pixels square and put the axle line at wheel-centre height, so one calibration lines the whole picture up
        const sc = (r.view === 'top' ? c.scaleY : c.scaleX) ?? 0;
        if (sc > 0) { c.scaleX = sc; c.scaleY = sc; if (r.view !== 'top') c.offset = [c.offset?.[0] ?? r.offset[0], t.a.v + ((pts[0].y + pts[1].y) / 2 - r.height / 2) * sc]; }
        designStore.update((d) => updateReference(d, r.id, c));
        const msg = `${r.name} calibrated: ${t.lengthLabel.toLowerCase()} ${t.length.toFixed(2)} m, scale and height set. Calibrate the other views too.`;
        notify(msg);
      }
      setCalib(null);
      return;
    }
    if (assist.pick) {
      // click inside a closed shape: its outline becomes a closed line, then pick its role
      e.preventDefault();
      if (!gray || !ref0) { notify(`Load a ${view} image first (Reference images).`, 'error'); return; }
      const r = regionOutline(gray, ref0, { h: q.x, v: -q.y });
      if (!r.points) { notify(r.error ?? 'Could not outline that area.', 'error'); return; }
      assist.setPick(false);
      setDraw({ stage: 'assign', pts: r.points });
      return;
    }
    if (draw?.stage === 'place') {
      // Draw line: every click places a point (over the reference image or the plain grid)
      e.preventDefault();
      svg.current?.focus();
      const s = snapQ(q, e, draw.pts[draw.pts.length - 1]);
      const np = [...draw.pts, s.point];
      if (draw.tool === 'arc' && np.length >= 3) { onFinishDraw(false, np); return; }
      setDraw({ ...draw, pts: np });
      return;
    }
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    drag.current = { kind: 'pan', x: e.clientX, y: e.clientY };
    setSel(null); setHl(null);
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) {
      if (draw?.stage === 'place') setPreview(snapQ(toSvg(e), e, draw.pts[draw.pts.length - 1]));
      else if (preview) setPreview(null);
      return;
    }
    if (d.kind === 'tangent') {
      const c = allCurves(bp).find((x) => x.id === d.id), p = c?.points[d.i];
      if (!c || !p) return;
      const pl = planeOf(toSvg(e)), dh = fromPlane(view, pl.h) - p.h, dv = pl.v - p.v;
      const t: [number, number] = [d.sign * dh, d.sign * dv];
      if (Math.hypot(t[0], t[1]) < 0.003) return;
      designStore.update((dd) => { const cur = dd.body.blueprint && allCurves(dd.body.blueprint).find((x) => x.id === d.id); return cur ? patchCurve(dd, setTangent(cur, d.i, t)) : dd; }, `bp:tan:${d.id}:${d.i}`);
      const now = performance.now();
      if (bp.live !== false && liveOk() && now - d.last > Math.max(60, 2 * fitMs)) { d.last = now; onFit(`bp:tan:${d.id}:${d.i}`, true); }
      return;
    }
    if (d.kind === 'handle') {
      const c = allCurves(bp).find((x) => x.id === d.id);
      if (!c) return;
      const now = performance.now(), commit = liveOk() && now - d.last > Math.max(60, 2 * fitMs);
      if (commit) d.last = now;
      const ref = c.points[d.i > 0 ? d.i - 1 : Math.min(1, c.points.length - 1)];
      const s = snapQ(toSvg(e), e, ref ? { ...ref, h: toPlane(view, ref.h) } : undefined, { id: c.id, i: d.i });
      place(c, d.i, { x: s.x, y: s.y }, commit);
    } else {
      const el = svg.current!.getBoundingClientRect(), k = box.w / el.width;
      setVb({ ...box, x: box.x - (e.clientX - d.x) * k, y: box.y - (e.clientY - d.y) * k });
      d.x = e.clientX; d.y = e.clientY;
    }
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === 'handle') { dragging.active = false; designStore.endCoalesce(); }
    if (d?.kind === 'tangent') { dragging.active = false; designStore.endCoalesce(); }
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const q = toSvg(e), f = e.deltaY > 0 ? 1.15 : 1 / 1.15;
    setVb({ view, x: q.x - (q.x - box.x) * f, y: q.y - (q.y - box.y) * f, w: box.w * f, h: box.h * f });
  };
  const startHandle = (e: PointerEvent, id: string, i: number) => {
    if (e.button !== 0) return;
    capNoted = false;
    // while a new line is being placed, or two stencil points are being picked, a click on an old handle is a click on the canvas
    if (draw?.stage === 'place' || session.get().stencilPts) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    drag.current = { kind: 'handle', id, i, last: 0 };
    dragging.active = true;
    setSel({ id, i });
  };
  const startTangent = (e: PointerEvent, id: string, i: number, sign: 1 | -1) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    drag.current = { kind: 'tangent', id, i, sign, last: 0 };
    dragging.active = true;
  };
  const addAt = (e: MouseEvent, c: BlueprintCurve) => {
    const pl = planeOf(toSvg(e));
    designStore.update((d) => patchCurve(d, insertHandle(c, fromPlane(view, pl.h), pl.v)));
  };
  const deletePoint = (c: BlueprintCurve, i: number) => {
    if (!canRemoveHandle(c, i)) { notify('Keep at least three points; open-line end points define the line span.', 'error'); return; }
    designStore.update((d) => patchCurve(d, removeHandle(c, i)));
    setSel(null); onFit();
  };
  const key = (e: KeyboardEvent) => {
    if (draw) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
      const c = allCurves(bp).find((x) => x.id === sel.id);
      if (c) { deletePoint(c, sel.i); e.preventDefault(); }
    }
  };
  const curves = allCurves(bp).filter((c) => c.view === view);
  const marks = disagreementsOf(design).flatMap((x) => x.marks.filter((m) => m.view === view).map((m) => ({ ...m, x })));
  const drawRoleInfo = draw?.role ? roleInfo(draw.role) : undefined;
  const drawClosed = !!drawRoleInfo?.closed, drawHalf = !!drawRoleInfo?.half;
  const measurement = preview ? drawingMeasurement(preview.point, draw?.pts[draw.pts.length - 1]) : null;

  return (
    <div class="bp-editor" data-testid="blueprint-editor">
      {assist.fullscreen && <div class={`bp-pane-title ${assist.active ? 'on' : ''}`}>{VIEW_NAMES[view]} view</div>}
      <svg ref={svg} class={`${calib ? 'calibrating' : ''} ${draw?.stage === 'place' || assist.pick ? 'drawing' : ''}`} viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} tabIndex={0} role="application" aria-label={`${view} blueprint view`}
        onPointerDown={down} onPointerMove={move} onPointerLeave={() => { if (!drag.current) setPreview(null); }} onPointerUp={up} onPointerCancel={up} onWheel={wheel} onKeyDown={key} onDblClick={() => { if (draw?.stage === 'place') onFinishDraw(true); }}>
        {images.map((r) => {
          const fx = r.flipX ? -1 : 1, fy = r.flipY ? -1 : 1;
          return <image key={r.id} href={r.dataUrl} width={r.width} height={r.height} opacity={r.opacity} pointer-events="none"
            transform={`translate(${r.offset[0]} ${-r.offset[1]}) scale(${referenceScales(r).x * fx} ${referenceScales(r).y * fy}) translate(${-r.width / 2} ${-r.height / 2})`} />;
        })}
        <Grid frame={box} />
        <Guides view={view} bounds={bounds} layout={layout} />
        {setupOn && view === 'side' && <SetupGuideLines />}
        {floors.length > 0 && <PackagingOverlay floors={floors} />}
        {showBuilt && <BuiltOverlay view={view} />}
        {assist.link && <LinkGuides view={view} link={assist.link} frame={box} />}
        {view === 'side' && <line x1={frame.x} x2={frame.x + frame.w} y1={0} y2={0} class="bp-ground" />}
        {view !== 'side' && <line x1={0} x2={0} y1={frame.y} y2={frame.y + frame.h} class="bp-axis" />}
        {curves.map((c) => surf[c.id] && <path key={`s${c.id}`} class="bp-surface" d={'M' + surf[c.id].map(([h, v]) => {
          const def = curveDef(c.id)!; const hh = def.kind === 'section' ? toPlane(view, h) : h;
          return `${hh.toFixed(4)},${(-v).toFixed(4)}`;
        }).join('L')} />)}
        {curves.map((c) => {
          const activeId = selId ?? hoverId, col = roleColor(c.id), dash = DASH[roleStyle(c.id)], on = activeId === c.id, state = activeId ? (on ? 'hl' : 'dim') : '';
          if (c.visible === false) return null;
          return <g key={c.id} class={`bp-role ${state}`} data-role={c.id}>
            {mirrored(c) && <path d={pathOf(c, true)} class="bp-halo mirror" />}
            {mirrored(c) && <path d={pathOf(c, true)} class="bp-curve mirror" stroke={col} stroke-dasharray={dash} />}
            <path d={pathOf(c, false)} class="bp-halo" />
            <path d={pathOf(c, false)} class="bp-curve" stroke={col} stroke-dasharray={dash} />
            <path d={pathOf(c, false)} class="bp-hit" onPointerEnter={() => { if (draw?.stage !== 'place') setHoverId(c.id); }} onPointerLeave={() => setHoverId(null)} onPointerDown={(e) => { if (draw?.stage === 'place' || session.get().stencilPts) return; e.stopPropagation(); setSel(null); setHl(c.id); }} onDblClick={(e) => addAt(e, c)} />
            {c.points.map((p, i) => {
              const x = toPlane(view, p.h), y = -p.v, on = sel?.id === c.id && sel.i === i, r = unit * (on ? 5.5 : 4);
              return p.corner
                ? <rect key={i} x={x - r} y={y - r} width={2 * r} height={2 * r} class={`bp-handle ${on ? 'on' : ''}`} stroke={col} onPointerDown={(e) => startHandle(e, c.id, i)} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); deletePoint(c, i); }} />
                : <circle key={i} cx={x} cy={y} r={r} class={`bp-handle ${on ? 'on' : ''}`} stroke={col} onPointerDown={(e) => startHandle(e, c.id, i)} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); deletePoint(c, i); }} />;
            })}
          </g>;
        })}
        {sel && (() => {
          const c = curves.find((x) => x.id === sel.id), p = c?.points[sel.i];
          if (!c || !p || c.visible === false || (!assist.tangents && !p.t)) return null;
          const tv = p.t ?? autoTangent(c.points, sel.i), x = toPlane(view, p.h), y = -p.v, dx = toPlane(view, tv[0]), dy = -tv[1], r = unit * 4.5;
          return <g class="bp-tangent" data-testid="bp-tangent-grips">
            <line x1={x - dx} y1={y - dy} x2={x + dx} y2={y + dy} />
            {([1, -1] as const).map((sg) => <rect key={sg} x={x + sg * dx - r} y={y + sg * dy - r} width={2 * r} height={2 * r} transform={`rotate(45 ${x + sg * dx} ${y + sg * dy})`} class={`bp-tangent-grip ${p.t ? 'custom' : ''}`} data-testid={`bp-tangent-grip-${sg > 0 ? 'out' : 'in'}`} onPointerDown={(e) => startTangent(e, c.id, sel.i, sg)} />)}
          </g>;
        })()}
        {assist.markers && marks.map((m, i) => <g key={i} class="bp-conflict" data-testid="bp-conflict-mark" onPointerDown={(e) => { e.stopPropagation(); setSel(null); setHl(m.x.outline); }}>
          <title>{m.x.message}</title>
          <circle cx={m.h} cy={-m.v} r={unit * 8} />
          <text x={m.h + unit * 11} y={-m.v - unit * 9} font-size={unit * 12}>{m.x.mm} mm</text>
        </g>)}
        {draw && draw.pts.length > 0 && <g class="bp-drawing" pointer-events="none" data-testid="blueprint-drawing">
          {drawHalf && <path class="bp-draft mirror" d={'M' + mirrorHandles(draw.pts).map((p) => `${p.h},${-p.v}`).join('L')} />}
          <path class="bp-halo" d={'M' + draw.pts.map((p) => `${p.h},${-p.v}`).join('L') + (drawClosed && draw.pts.length > 2 ? 'Z' : '')} />
          <path class="bp-draft" d={'M' + draw.pts.map((p) => `${p.h},${-p.v}`).join('L') + (drawClosed && draw.pts.length > 2 ? 'Z' : '')} />
          {draw.pts.map((p, i) => <circle key={i} cx={p.h} cy={-p.v} r={unit * (i === 0 ? 5 : 3.5)} class={`bp-draft-pt ${i === 0 ? 'first' : ''}`} />)}
        </g>}
        {draw?.stage === 'place' && preview && <g class="bp-preview" pointer-events="none" data-testid="blueprint-preview">
          {draw.pts.length > 0 && <line x1={draw.pts[draw.pts.length - 1].h} y1={-draw.pts[draw.pts.length - 1].v} x2={preview.x} y2={preview.y} />}
          <circle cx={preview.x} cy={preview.y} r={unit * 4} />
        </g>}
        {stencilPts && assist.active && stencilPts.map((p, i) => <g key={i} pointer-events="none" class="bp-stencil-pt"><circle cx={p.h} cy={-p.v} r={unit * 6} /><text x={p.h + unit * 9} y={-p.v - unit * 7} font-size={unit * 12}>{i + 1}</text></g>)}
        {preview?.kind && <circle cx={preview.x} cy={preview.y} r={unit * 7} class="bp-snap-mark" data-testid="snap-mark"><title>{preview.label ?? humanizeIdentifier(preview.kind)}</title></circle>}
      </svg>
      {assist.pick && <p class="muted" role="status" data-testid="blueprint-pick-status">Click inside a closed shape (window, door, lamp, grille): its outline becomes a closed line. Esc cancels.</p>}
      {draw?.stage === 'place' && <p class="muted" role="status" data-testid="blueprint-draw-status">{draw.role ? `Drawing ${roleInfo(draw.role)?.label}. ` : ''}{draw.pts.length} point{draw.pts.length === 1 ? '' : 's'}. {draw.tool === 'arc' ? 'Arc: click the start, a point on the arc, then the end.' : draw.tool === 'line' ? 'Straight line: click two or more points; double-click or Enter finishes.' : 'Click to place points; double-click or Enter to finish.'} {drawHalf ? 'The other half mirrors automatically. ' : ''}Shift locks 15° angles; Alt bypasses snapping; Ctrl+Z/Backspace removes the last point; Esc cancels.{measurement && <span class="bp-draw-readout mono"> Position {measurement.hMm} mm, height {measurement.vMm} mm{measurement.lengthMm !== undefined ? ` · segment ${measurement.lengthMm} mm at ${measurement.angleDeg}°` : ''}{preview?.label ? ` · snapped to ${preview.label}` : ''}</span>}{drawMsg && <span class="warn-text"> {drawMsg}</span>}</p>}
      <div class="row-actions wrap">
        {!assist.fullscreen && <>
        <button class={`btn small ${draw?.stage === 'place' ? 'on' : ''}`} data-testid="blueprint-draw-line" aria-pressed={draw?.stage === 'place'} title="Place points over the stencil or grid, then say what the line is"
          onClick={() => { if (draw) onCancelDraw(); else { assist.onActivate(view); onStartDraw(); } }}>{draw?.stage === 'place' ? 'Cancel drawing' : 'Draw line'}<Hint id="blueprint.draw" /></button>
        {draw?.stage === 'place' && <button class="btn small" data-testid="blueprint-draw-finish" disabled={draw.pts.length < (draw.tool === 'line' ? 2 : 3)} title={draw.pts.length < (draw.tool === 'line' ? 2 : 3) ? `Place at least ${draw.tool === 'line' ? 2 : 3} points first` : drawClosed ? 'Close this shape (or press Enter)' : 'Finish this line (or press Enter)'} onClick={() => onFinishDraw()}>{drawClosed ? 'Close shape' : 'Finish line'}</button>}
        </>}
        <button class="btn small" onClick={() => setVb(null)}>Reset view</button>
        <details class="bp-more bp-tools" data-testid="blueprint-draw-tools">
          <summary>Drawing tools</summary>
          <div class="row-actions wrap">
            {!assist.fullscreen && <>
            <ToolButtons draw={draw} tangents={assist.tangents} markers={assist.markers} onTool={(t) => { if (draw?.tool === t) onCancelDraw(); else { assist.onActivate(view); onStartDraw(t); } }} setTangents={assist.setTangents} setMarkers={assist.setMarkers} />
            <button class={`btn small ${assist.pick && assist.active ? 'on' : ''}`} data-testid="blueprint-click-inside" aria-pressed={assist.pick} disabled={!ref0} title="Click inside a closed shape in the image to get its outline" onClick={() => { assist.onActivate(view); assist.setPick(!assist.pick); }}>Click inside<Hint id="blueprint.clickInside" /></button>
            </>}
            <button class="btn small" data-testid="blueprint-trace-view" disabled={!ref0} title="Trace this view's outline from its image" onClick={() => assist.traceView(view)}>Trace this view</button>
            {ref0 && <button class={`btn small ${calib ? 'on' : ''}`} data-testid="blueprint-calibrate" title={view === 'front' || view === 'rear' ? 'Click the left then the right wheel centre in the image: sets scale and height from the track' : 'Click the front then the rear wheel centre in the image: sets scale and height from the wheelbase'} onClick={() => setCalib(calib ? null : { id: ref0.id, pts: [] })}>{calib ? `Click wheel centre ${calib.pts.length + 1} of 2… (cancel)` : view === 'front' || view === 'rear' ? 'Calibrate by track' : 'Calibrate by wheelbase'}<Hint id="reference.axisCalibration" /></button>}
            {view === 'top' && ref0 && (() => {
              const side = refs.find((r) => r.view === 'side' && (r.dimensions?.length ?? 0) > 0);
              return side && !side.flipX ? <button class="btn small" data-testid="blueprint-match-side" title="Use the calibrated Side picture's scale and length position for this Top picture (same drawing set, front at the bottom)"
                onClick={() => { const k = referenceScales(side).x; designStore.update((d) => updateReference(d, ref0.id, { scaleX: k, scaleY: k, flipX: false, flipY: false, offset: [0, side.offset[0]] })); notify('Top picture scaled and placed to match the Side picture.'); }}>Match scale to Side<Hint id="blueprint.matchSide" /></button> : null;
            })()}
          </div>
        </details>
      </div>
    </div>
  );
}

const VIEW_NAMES: Record<ReferenceView, string> = { side: 'Side', top: 'Top', front: 'Front', rear: 'Rear' };

/** Guide lines through the selected point of another view (same world coordinate). */
function LinkGuides({ view, link, frame }: { view: ReferenceView; link: WorldLink; frame: { x: number; y: number; w: number; h: number } }) {
  const g = guideIn(view, link);
  if (!g) return null;
  const vert = (h: number, m = false) => <line key={`h${h}${m}`} x1={h} x2={h} y1={frame.y} y2={frame.y + frame.h} class={`bp-link ${m ? 'mirror' : ''}`} />;
  return <g pointer-events="none" data-testid="link-guides">
    {g.h !== undefined && vert(g.h)}
    {g.hMirror !== undefined && g.hMirror !== g.h && vert(g.hMirror, true)}
    {g.v !== undefined && <line x1={frame.x} x2={frame.x + frame.w} y1={-g.v} y2={-g.v} class="bp-link" />}
  </g>;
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
