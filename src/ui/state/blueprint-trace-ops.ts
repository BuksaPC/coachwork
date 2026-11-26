/**
 * Auto-trace: turns the reference images into blueprint curves. Per view the outer silhouette is extracted
 * (image-trace.ts: aerials, label text, other drawings and mirror-sized bumps removed, wheels bridged), then fitted with a
 * handful of handles and sharp corners where the line turns hard, and stored like hand-drawn lines (addDrawnLine).
 */
import type { CarDesign, ReferenceImage, ReferenceView } from '../../core/design';
import { fitHandles, halfWidthAboutCentre, sideProfile, silhouette, trimSteepEnds, type Gray, type Pt } from '../reference/image-trace';
import { addDrawnLine, curveOfRole } from './blueprint-ops';

export interface TraceLayout { wheelbase: number; wheelRadiusFront: number; wheelRadiusRear: number }
export interface TraceInput { ref: ReferenceImage; gray: Gray }
export interface TraceResult { design: CarDesign; traced: string[]; notes: string[] }

const MAX = { top: 14, sill: 4, plan: 14, secM: 10, secF: 8, secR: 8 } as const;
const ensure3 = (p: Pt[]): Pt[] => (p.length >= 3 || p.length < 2 ? p : [p[0], { h: (p[0].h + p[1].h) / 2, v: (p[0].v + p[1].v) / 2 }, p[1]]);

/** Dense half section from the centre at the bottom, out along the silhouette, back to the centre at the top. */
function sectionDense(rows: { v: number; w: number }[], zStart: number, zEnd: number): Pt[] {
  const r = rows.filter((p) => p.v >= zStart && p.v <= zEnd);
  if (r.length < 4) return [];
  return [{ h: 0, v: r[0].v }, ...r.map((p) => ({ h: p.w, v: p.v })), { h: 0, v: r[r.length - 1].v }];
}

export function autoTrace(d: CarDesign, inputs: Partial<Record<ReferenceView, TraceInput>>, layout?: TraceLayout, only?: ReferenceView): TraceResult {
  const notes: string[] = [], traced: string[] = [];
  let cur = d;
  const put = (id: string, view: ReferenceView, pts: Pt[]) => {
    const r = addDrawnLine(cur, id, pts.map(({ h, v, corner }) => ({ h, v, ...(corner ? { corner } : {}) })), view, true);
    if (r.error) notes.push(`${id}: ${r.error}`); else { cur = r.design; traced.push(id); }
  };
  const want = (v: ReferenceView) => !only || only === v;
  let noseZ: number | undefined, tailZ: number | undefined;

  const side = inputs.side;
  if (side && want('side')) {
    const sil = silhouette(side.gray, side.ref);
    if (!sil) notes.push('Side view: could not find the car outline (is the background plain and the outline closed?).');
    else {
      const wb = layout?.wheelbase, spans: [number, number][] = [];
      if (layout && wb) {
        spans.push([-wb / 2 - layout.wheelRadiusFront * 1.15, -wb / 2 + layout.wheelRadiusFront * 1.15], [wb / 2 - layout.wheelRadiusRear * 1.15, wb / 2 + layout.wheelRadiusRear * 1.15]);
      } else notes.push('Side view: wheels not bridged (the car layout is not built yet).');
      const prof = sideProfile(sil, spans);
      const top = fitHandles(trimSteepEnds(prof.top), { maxPoints: MAX.top });
      put('top', 'side', top);
      if (top.length) { noseZ = top[0].v; tailZ = top[top.length - 1].v; }
      if (wb) {
        const mid = prof.bottom.filter((p) => Math.abs(p.h) <= wb / 2 - 1.1 * Math.max(layout!.wheelRadiusFront, layout!.wheelRadiusRear));
        if (mid.length > 4) put('sill', 'side', ensure3(fitHandles(mid, { maxPoints: MAX.sill, cornerDeg: 90 })));
      }
    }
  }
  const topIn = inputs.top;
  if (topIn && want('top')) {
    const sil = silhouette(topIn.gray, topIn.ref);
    if (!sil) notes.push('Top view: could not find the car outline.');
    else {
      const rows = halfWidthAboutCentre(sil, 0.2);
      if (rows.length > 5) put('plan', 'top', fitHandles([{ h: 0, v: rows[0].v }, ...rows.map((p) => ({ h: p.w, v: p.v })), { h: 0, v: rows[rows.length - 1].v + 0.006 }], { maxPoints: MAX.plan }));
    }
  }
  for (const view of ['front', 'rear'] as const) {
    const inp = inputs[view];
    if (!inp || !want(view)) continue;
    const sil = silhouette(inp.gray, inp.ref);
    if (!sil) { notes.push(`${view[0].toUpperCase()}${view.slice(1)} view: could not find the car outline.`); continue; }
    const rows = halfWidthAboutCentre(sil, 0.2);
    if (rows.length < 8) continue;
    const zTop = rows[rows.length - 1].v, zStart = Math.max(rows[0].v, 0.15 * zTop);
    if (view === 'front') {
      put('secM', 'front', fitHandles(sectionDense(rows, zStart, zTop), { maxPoints: MAX.secM }));
      const nose = noseZ ?? curveOfRole(cur.body.blueprint, 'top')?.points[0]?.v;
      if (nose) put('secF', 'front', fitHandles(sectionDense(rows, zStart, Math.min(zTop, nose * 1.05)), { maxPoints: MAX.secF }));
      else notes.push('Front section: the nose section needs a profile top line (trace the side view first).');
    } else {
      const tail = tailZ ?? (() => { const t = curveOfRole(cur.body.blueprint, 'top')?.points; return t?.[t.length - 1]?.v; })();
      if (tail) put('secR', 'rear', fitHandles(sectionDense(rows, zStart, Math.min(zTop, tail * 1.05)), { maxPoints: MAX.secR }));
      else notes.push('Rear section: needs a profile top line (trace the side view first).');
    }
  }
  if (!traced.length && !notes.length) notes.push('No reference images to trace. Load blueprint images with Reference images.');
  return { design: cur, traced, notes };
}
