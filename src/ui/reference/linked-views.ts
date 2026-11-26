/**
 * Linked views: a point in one blueprint view fixes world coordinates that other views show as guide lines.
 * Plane coordinates (h across, v up) per view: side (y, z), top (x, y), front (x, z), rear (-x, z).
 */
import type { ReferenceView } from '../../core/design';

export interface WorldLink { x?: number; y?: number; z?: number; from: ReferenceView }
export interface Guide { /** Vertical guide at this plane h. */ h?: number; /** Horizontal guide at this plane v. */ v?: number; /** Mirror image of the vertical guide (x views). */ hMirror?: number }

/** World coordinates a plane point fixes (the plane h, v as drawn: the rear view's h is -x). */
export function worldOf(view: ReferenceView, h: number, v: number): WorldLink {
  if (view === 'side') return { y: h, z: v, from: view };
  if (view === 'top') return { x: h, y: v, from: view };
  if (view === 'front') return { x: h, z: v, from: view };
  return { x: -h, z: v, from: view };
}

/** Guide lines the link draws in `view` (none for the view it came from). */
export function guideIn(view: ReferenceView, w: WorldLink): Guide | null {
  if (w.from === view) return null;
  const g: Guide = {};
  if (view === 'side') { g.h = w.y; g.v = w.z; }
  else if (view === 'top') { if (w.x !== undefined) { g.h = w.x; g.hMirror = -w.x; } g.v = w.y; }
  else { const x = view === 'front' ? w.x : w.x === undefined ? undefined : -w.x; if (x !== undefined) { g.h = x; g.hMirror = -x; } g.v = w.z; }
  return g.h === undefined && g.v === undefined ? null : g;
}
