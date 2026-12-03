/**
 * Draw Blueprint lines directly in the 3D viewer: the camera snaps to a flat orthographic side / front / rear / top view,
 * clicks place the points of the line being drawn (the same draw state as the side-panel canvas, see
 * state/blueprint-session.ts) and the blueprint lines of the view are drawn over the car. Right-drag pans, wheel zooms.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { sampleCurve } from '../../body/blueprint';
import { roleColor, roleInfo } from '../../body/blueprint-roles';
import { curveDef } from '../../body/blueprint';
import { sampleLoop } from '../../body/blueprint-features';
import type { BlueprintCurve, ReferenceView } from '../../core/design';
import { designStore, requestView, ui } from '../state/app';
import { allCurves } from '../state/blueprint-ops';
import { session, sessionActions, setDraw, useSession } from '../state/blueprint-session';
import { useStore } from '../state/store';
import type { SceneController } from './scene';
import { setupGuides } from '../../body/blueprint-setup';
import { drawingMeasurement, mirrorHandles, snapDrawingPoint, type DrawingSnapCandidate, type DrawingSnapResult } from '../../body/blueprint-draw';
import { humanizeIdentifier } from '../components/display-labels';

/** Plane coordinates of a stored handle: the rear view looks along -x, so its handles hold the negated plane value. */
const planeH = (view: ReferenceView, h: number) => (view === 'rear' ? -h : h);

export function BlueprintViewerDraw({ scene, host }: { scene: SceneController | null; host: { current: HTMLDivElement | null } }) {
  const view = useSession((s) => s.view);
  const draw = useSession((s) => s.draw);
  const bp = useStore(designStore.state, (s) => s.design.body.blueprint);
  const guideOn = useSession((s) => s.guideOn) === true;
  const precisionSnap = useSession((s) => s.precisionSnap);
  const sg = useStore(designStore.state, (s) => setupGuides(s.design));
  const [, tick] = useState(0);
  const [cursor, setCursor] = useState<DrawingSnapResult | null>(null);
  const key = useRef('');
  const wasOrtho = useRef(ui.get().ortho);

  // snap the camera to the view's orthographic projection while the overlay is on
  useEffect(() => {
    wasOrtho.current = ui.get().ortho;
    return () => { ui.patch({ ortho: wasOrtho.current }); };
  }, []);
  useEffect(() => {
    // the orthographic projection has to be on before the camera is placed (the view distance depends on it)
    if (ui.get().ortho) { requestView(`bp-${view}`); return; }
    ui.patch({ ortho: true });
    const t = setTimeout(() => requestView(`bp-${view}`), 60);
    return () => clearTimeout(t);
  }, [view]);

  // The viewport's own view buttons (3/4, Side, Front, Rear, Top) move the camera without telling the blueprint: the overlay
  // would keep drawing the old view's lines on the new camera. A flat view switches the blueprint view to match; 3/4 and the
  // other free views switch the drawing overlay off, since lines only line up in a flat view.
  const req = useStore(ui, (s) => s.viewRequest);
  const seen = useRef(req?.n);
  useEffect(() => {
    if (req?.n === seen.current) return; // a request made before the overlay opened is not a click on it
    seen.current = req?.n;
    const m = req && /^(side|front|rear|top)$/.exec(req.preset);
    if (m) { if (m[1] !== session.get().view) session.patch({ view: m[1] as ReferenceView, draw: null }); requestView(`bp-${m[1]}`); }
    else if (req && !req.preset.startsWith('bp-')) session.patch({ viewerDraw: false });
  }, [req?.n]);

  // the proportions card changed the car's size: frame it again (after the rebuild), unless a line is being drawn
  const sizeKey = `${sg.length.toFixed(2)}:${sg.height.toFixed(2)}`;
  useEffect(() => {
    if (!guideOn || view !== 'side' || session.get().draw) return;
    const t = setTimeout(() => requestView(`bp-${view}`), 450);
    return () => clearTimeout(t);
  }, [sizeKey, guideOn, view]);

  // follow the camera: redraw the overlay when it moves
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const k = scene?.cameraKey() ?? '';
      if (k !== key.current) { key.current = k; tick((n) => n + 1); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [scene]);

  // clicks place points while a line is being drawn (captured before the orbit controls see them)
  useEffect(() => {
    const el = host.current;
    if (!el || !scene) return;
    let start: { x: number; y: number } | null = null;
    const point = (e: PointerEvent): DrawingSnapResult | null => {
      const v = session.get().view, p = scene.viewPlanePoint(v, e.clientX, e.clientY);
      if (!p) return null;
      const raw = { h: p[0], v: p[1] };
      if (e.altKey || !session.get().precisionSnap) return { point: raw, kind: null };
      const p12 = scene.viewPlanePoint(v, e.clientX + 12, e.clientY), radius = p12 ? Math.max(0.005, Math.hypot(p12[0] - p[0], p12[1] - p[1])) : 0.05;
      const d = designStore.design, b = d.body.blueprint, g = setupGuides(d);
      const candidates: DrawingSnapCandidate[] = (b ? allCurves(b) : []).filter((c) => c.view === v).flatMap((c) => c.points.map((q, i) => ({ h: planeH(v, q.h), v: q.v, kind: 'point' as const, label: `${roleInfo(c.id)?.short ?? humanizeIdentifier(c.id)} #${i + 1}` })));
      if (v === 'side') candidates.push({ h: g.wheelF.h, v: g.wheelF.r, kind: 'anchor', label: 'front wheel centre' }, { h: g.wheelR.h, v: g.wheelR.r, kind: 'anchor', label: 'rear wheel centre' });
      const previous = session.get().draw?.stage === 'place' ? session.get().draw!.pts.at(-1) : undefined;
      return snapDrawingPoint(raw, { previous, candidates, radius, grid: 0.01, axes: v === 'side' ? { v: [0] } : { h: [0], v: v === 'top' ? [] : [0] }, angleSnap: e.shiftKey });
    };
    const down = (e: PointerEvent) => {
      const d = session.get().draw;
      if (e.button !== 0 || d?.stage !== 'place') return;
      e.stopPropagation(); e.preventDefault();
      start = { x: e.clientX, y: e.clientY };
    };
    const up = (e: PointerEvent) => {
      const d = session.get().draw;
      if (!start || d?.stage !== 'place') { start = null; return; }
      const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5;
      start = null;
      if (moved) return;
      const p = point(e);
      if (!p) return;
      const np = [...d.pts, p.point];
      if (d.tool === 'arc' && np.length >= 3) { sessionActions.finishDraw?.(false, np); return; }
      setDraw({ ...d, pts: np });
    };
    const move = (e: PointerEvent) => { if (session.get().draw?.stage === 'place') setCursor(point(e)); else setCursor(null); };
    const leave = () => setCursor(null);
    const dbl = () => { if (session.get().draw?.stage === 'place') sessionActions.finishDraw?.(true); };
    el.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up);
    el.addEventListener('pointermove', move, true);
    el.addEventListener('pointerleave', leave);
    el.addEventListener('dblclick', dbl);
    return () => { el.removeEventListener('pointerdown', down, true); window.removeEventListener('pointerup', up); el.removeEventListener('pointermove', move, true); el.removeEventListener('pointerleave', leave); el.removeEventListener('dblclick', dbl); };
  }, [scene, host]);

  if (!scene || !bp) return null;
  const pt = (h: number, v: number) => { const p = scene.projectPlane(view, h, v); return `${p.x.toFixed(1)},${p.y.toFixed(1)}`; };
  const path = (c: BlueprintCurve, mirror: boolean) => {
    const def = curveDef(c.id), loop = !!def && 'kind' in def && def.kind === 'loop', closed = !!def && 'closed' in def && !!def.closed;
    const pts = c.points.map((p) => ({ ...p, h: planeH(view, p.h) * (mirror ? -1 : 1) }));
    const poly = (loop ? sampleLoop : sampleCurve)(closed ? [...pts, { ...pts[0], corner: true }] : pts);
    return 'M' + poly.map(([h, v]) => pt(h, v)).join('L');
  };
  const half = (c: BlueprintCurve) => { const def = curveDef(c.id); return !!def && def.view !== 'side' && !('kind' in def && def.kind === 'loop') && !('closed' in def && def.closed); };
  const curves = allCurves(bp).filter((c) => c.view === view && c.visible !== false);
  const role = draw?.role ? roleInfo(draw.role) : undefined;
  const measure = cursor ? drawingMeasurement(cursor.point, draw?.stage === 'place' ? draw.pts.at(-1) : undefined) : null;
  return (
    <div class="bp-viewer-draw" data-testid="bp-viewer-draw">
      <svg width="100%" height="100%" aria-hidden="true">
        {guideOn && view === 'side' && <g data-testid="bp-viewer-setup-guides" fill="none" stroke="#5aa9ff" stroke-opacity="0.6" stroke-width="1" stroke-dasharray="2 4">
          <path d={`M${pt(sg.frontLimit, 0)}L${pt(sg.frontLimit, sg.height)}L${pt(sg.rearLimit, sg.height)}L${pt(sg.rearLimit, 0)}`} />
          <path d={`M${pt(sg.wheelF.h, 0)}L${pt(sg.wheelF.h, sg.height)}M${pt(sg.wheelR.h, 0)}L${pt(sg.wheelR.h, sg.height)}`} />
          <path d={`M${pt(sg.frontLimit, 0)}L${pt(sg.rearLimit, 0)}`} stroke-opacity="0.9" stroke-dasharray="none" />
        </g>}
        {curves.map((c) => <g key={c.id}>
          {half(c) && <path d={path(c, true)} fill="none" stroke={roleColor(c.id)} stroke-opacity="0.5" stroke-width="2" />}
          <path d={path(c, false)} fill="none" stroke="#0b0e12" stroke-opacity="0.6" stroke-width="4.5" />
          <path d={path(c, false)} fill="none" stroke={roleColor(c.id)} stroke-width="2.4" />
        </g>)}
        {draw?.stage === 'place' && draw.pts.length > 0 && <g>
          {role?.half && <path d={'M' + mirrorHandles(draw.pts).map((p) => pt(p.h, p.v)).join('L')} fill="none" stroke="#fff" stroke-opacity="0.45" stroke-width="2" stroke-dasharray="6 4" />}
          <path d={'M' + draw.pts.map((p) => pt(p.h, p.v)).join('L') + (role?.closed && draw.pts.length > 2 ? 'Z' : '')} fill="none" stroke="#fff" stroke-width="2" stroke-dasharray="6 4" />
          {draw.pts.map((p, i) => { const [x, y] = pt(p.h, p.v).split(','); return <circle key={i} cx={x} cy={y} r={i === 0 ? 5 : 3.5} fill={i === 0 ? '#ffd000' : '#fff'} stroke="#0b0e12" />; })}
        </g>}
        {draw?.stage === 'place' && cursor && <g class="bp-viewer-preview">
          {draw.pts.length > 0 && <path d={`M${pt(draw.pts[draw.pts.length - 1].h, draw.pts[draw.pts.length - 1].v)}L${pt(cursor.point.h, cursor.point.v)}`} />}
          {(() => { const [x, y] = pt(cursor.point.h, cursor.point.v).split(','); return <circle cx={x} cy={y} r={cursor.kind ? 7 : 4} data-snap={cursor.kind ?? undefined}><title>{cursor.label ?? (cursor.kind ? humanizeIdentifier(cursor.kind) : '')}</title></circle>; })()}
        </g>}
      </svg>
      <div class="bp-viewer-hint" role="status">
        {draw?.stage === 'place'
          ? `Drawing ${role ? role.label : 'a line'} in the ${view} view: click to place points; Shift locks 15°, Alt bypasses snap, Ctrl+Z removes a point; Enter finishes, Esc cancels.${role?.half ? ' The other half mirrors automatically.' : ''}${measure ? ` h ${measure.hMm} mm, v ${measure.vMm} mm${measure.lengthMm !== undefined ? `, segment ${measure.lengthMm} mm at ${measure.angleDeg}°` : ''}${cursor?.label ? ` (${cursor.label})` : ''}.` : ''}`
          : `${view[0].toUpperCase()}${view.slice(1)} view. Choose a line to draw (guide step, or Draw line) and click on the car.`}
      </div>
    </div>
  );
}
