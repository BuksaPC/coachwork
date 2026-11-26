import { referenceScales } from '../../core/reference-calibration';
/**
 * Reference (tracing) images: pure maths and design edits. Images live in `design.references`, are shown only in
 * the editor viewport and are never read by the build or written into the BeamNG mod.
 *
 * Plane coordinates: each view has a screen-right axis R and screen-up axis U in world space (metres), so an image
 * sits at (h, v) = (world . R, world . U). Side: R=+Y U=+Z (the car faces left); front: R=+X; rear: R=-X; top: R=+X U=+Y.
 */
import type { CarDesign, ReferenceImage, ReferenceView } from '../../core/design';

export const REFERENCE_VIEWS: ReferenceView[] = ['side', 'front', 'rear', 'top'];
export const REFERENCE_WARN_BYTES = 4 * 1024 * 1024;

export const VIEW_AXES: Record<ReferenceView, { right: [number, number, number]; up: [number, number, number] }> = {
  side: { right: [0, 1, 0], up: [0, 0, 1] },
  front: { right: [1, 0, 0], up: [0, 0, 1] },
  rear: { right: [-1, 0, 0], up: [0, 0, 1] },
  top: { right: [1, 0, 0], up: [0, 1, 0] }
};

export interface PixelPoint { x: number; y: number }
export interface PlanePoint { h: number; v: number }
export interface Calibration { scale: number; scaleX: number; scaleY: number; offset: [number, number]; flipX: boolean; flipY: boolean }

/** Image pixel (origin top-left) to plane coordinates for the given placement. */
export function pixelToPlane(r: Pick<ReferenceImage, 'width' | 'height' | 'scale' | 'scaleX' | 'scaleY' | 'offset' | 'flipX' | 'flipY'>, p: PixelPoint): PlanePoint {
  const fx = r.flipX ? -1 : 1, fy = r.flipY ? -1 : 1;
  const s = referenceScales(r);
  return { h: r.offset[0] + (p.x - r.width / 2) * s.x * fx, v: r.offset[1] - (p.y - r.height / 2) * s.y * fy };
}

/**
 * Two clicked image points that should land on two known plane points (e.g. the front and rear wheel centres at
 * +-wheelbase/2, wheel radius high). Gives the metres-per-pixel scale and the offset that puts them there, and flips the
 * image when it shows the car the wrong way round (only along an axis the two targets differ on).
 */
export function calibrateTwoPoints(
  r: Pick<ReferenceImage, 'width' | 'height' | 'flipX' | 'flipY'>,
  a: PixelPoint, b: PixelPoint, ta: PlanePoint, tb: PlanePoint
): Calibration | null {
  const world = Math.hypot(tb.h - ta.h, tb.v - ta.v);
  // along a single axis measure the pixels along that axis, so slightly tilted clicks do not skew the scale
  const px = Math.abs(tb.v - ta.v) < 1e-6 ? Math.abs(b.x - a.x) : Math.abs(tb.h - ta.h) < 1e-6 ? Math.abs(b.y - a.y) : Math.hypot(b.x - a.x, b.y - a.y);
  if (px < 1e-6 || world < 1e-6) return null;
  const scale = world / px;
  const eps = 1e-6;
  let flipX = r.flipX, flipY = r.flipY;
  // pixel x grows right, pixel y grows down (plane v grows up)
  if (Math.abs(tb.h - ta.h) > eps && Math.abs(b.x - a.x) > eps && (b.x - a.x) * (flipX ? -1 : 1) * (tb.h - ta.h) < 0) flipX = !flipX;
  if (Math.abs(tb.v - ta.v) > eps && Math.abs(b.y - a.y) > eps && -(b.y - a.y) * (flipY ? -1 : 1) * (tb.v - ta.v) < 0) flipY = !flipY;
  const probe = { width: r.width, height: r.height, scale, offset: [0, 0] as [number, number], flipX, flipY };
  const at = pixelToPlane(probe, a);
  return { scale, scaleX: scale, scaleY: scale, flipX, flipY, offset: [ta.h - at.h, ta.v - at.v] };
}

/** Where the two calibration clicks should land for a view, from the car's layout. */
export function calibrationTargets(view: ReferenceView, l: { wheelbase: number; trackFront: number; trackRear: number; wheelRadiusFront: number; wheelRadiusRear: number }, wheelbase = l.wheelbase): { a: PlanePoint; b: PlanePoint; labelA: string; labelB: string; length: number; lengthLabel: string } {
  const r = (l.wheelRadiusFront + l.wheelRadiusRear) / 2;
  if (view === 'side') return { a: { h: -wheelbase / 2, v: r }, b: { h: wheelbase / 2, v: r }, labelA: 'front wheel centre', labelB: 'rear wheel centre', length: wheelbase, lengthLabel: 'Wheelbase' };
  if (view === 'top') return { a: { h: 0, v: -wheelbase / 2 }, b: { h: 0, v: wheelbase / 2 }, labelA: 'front axle centre', labelB: 'rear axle centre', length: wheelbase, lengthLabel: 'Wheelbase' };
  const t = view === 'front' ? l.trackFront : l.trackRear, rr = view === 'front' ? l.wheelRadiusFront : l.wheelRadiusRear;
  return { a: { h: -t / 2, v: rr }, b: { h: t / 2, v: rr }, labelA: 'left wheel centre (as seen)', labelB: 'right wheel centre (as seen)', length: t, lengthLabel: 'Track' };
}

/** Same as calibrationTargets but with a user-typed length replacing the wheelbase/track. */
export function targetsWithLength(view: ReferenceView, l: Parameters<typeof calibrationTargets>[1], length: number) {
  if (view === 'side' || view === 'top') return calibrationTargets(view, l, length);
  const t = calibrationTargets(view, l);
  return { ...t, a: { h: -length / 2, v: t.a.v }, b: { h: length / 2, v: t.b.v }, length };
}

export function totalBytes(refs: ReferenceImage[] | undefined): number {
  return (refs ?? []).reduce((n, r) => n + r.dataUrl.length, 0);
}
export function overBudget(refs: ReferenceImage[] | undefined): boolean {
  return totalBytes(refs) > REFERENCE_WARN_BYTES;
}

export function newReference(input: { name: string; dataUrl: string; width: number; height: number; view: ReferenceView }, id: string): ReferenceImage {
  const span = input.view === 'side' || input.view === 'top' ? 4.4 : 1.8;
  return {
    id, name: input.name, view: input.view, dataUrl: input.dataUrl, width: input.width, height: input.height,
    opacity: 0.5, visible: true, flipX: false, flipY: false, scale: span / Math.max(1, input.width),
    offset: [0, input.view === 'top' ? 0 : input.height * (span / Math.max(1, input.width)) / 2], front: true
  };
}

export function addReference(d: CarDesign, r: ReferenceImage): CarDesign {
  return { ...d, references: [...(d.references ?? []), r] };
}
export function updateReference(d: CarDesign, id: string, patch: Partial<ReferenceImage>): CarDesign {
  return { ...d, references: (d.references ?? []).map((r) => (r.id === id ? { ...r, ...patch, id: r.id } : r)) };
}
export function removeReference(d: CarDesign, id: string): CarDesign {
  const rest = (d.references ?? []).filter((r) => r.id !== id);
  const { references: _drop, ...without } = d;
  return rest.length ? { ...d, references: rest } : without;
}

/** A copy without editor-only data, for the build worker and any exporter. */
export function stripReferences<T extends { references?: unknown }>(d: T): T {
  if (!d || d.references === undefined) return d;
  const { references: _drop, ...rest } = d;
  return rest as T;
}

/** Which reference view the camera looks along, or null when it is not close to an axis (dir = target -> camera). */
export function viewOfDirection(dir: [number, number, number]): ReferenceView | null {
  const n = Math.hypot(...dir) || 1;
  const [x, y, z] = [dir[0] / n, dir[1] / n, dir[2] / n];
  if (x > 0.95) return 'side';
  if (y < -0.95) return 'front';
  if (y > 0.95) return 'rear';
  if (z > 0.95) return 'top';
  return null;
}
