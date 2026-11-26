/** Editor-only reference calibration. Never read by the vehicle build. */
import type { ReferenceImage, ReferenceView } from './design';

export type DimensionKind = 'wheelbase' | 'length' | 'height' | 'width' | 'track';
export type ImageAxis = 'x' | 'y';
export interface DimensionObservation {
  kind: DimensionKind;
  axis: ImageAxis;
  a: { x: number; y: number };
  b: { x: number; y: number };
  /** Printed dimension in metres (kept as evidence, not used as the measured result). */
  metres: number;
}
export type PixelRect = [number, number, number, number];
export interface ImageMeasurementMask {
  /** Inclusion rectangle in natural image pixels; absent = automatic car envelope + 250 mm. */
  crop?: PixelRect;
  /** Explicit exclusions for text, watermarks and dimension arrows. */
  exclude?: PixelRect[];
}

export function referenceScales(r: { scale: number; scaleX?: number; scaleY?: number }) {
  return { x: r.scaleX ?? r.scale, y: r.scaleY ?? r.scale };
}

export function planeToPixel(r: ReferenceImage, h: number, v: number): { x: number; y: number } {
  const s = referenceScales(r);
  return { x: r.width / 2 + (h - r.offset[0]) / (s.x * (r.flipX ? -1 : 1)),
    y: r.height / 2 + (r.offset[1] - v) / (s.y * (r.flipY ? -1 : 1)) };
}

export function dimensionAxis(view: ReferenceView, kind: DimensionKind): ImageAxis {
  return (kind === 'height' || (view === 'top' && (kind === 'length' || kind === 'wheelbase'))) ? 'y' : 'x';
}
export function viewDimensions(view: ReferenceView): DimensionKind[] {
  return view === 'side' ? ['wheelbase', 'length', 'height'] : view === 'top'
    ? ['wheelbase', 'length', 'width', 'track'] : ['track', 'width', 'height'];
}

/** Two clicks + printed dimension calibrate ONE axis, preserving the other axis and its alignment.
 * A/B run left->right (bottom->top for height; front->rear for top length).
 * Optional start/end world positions align axle centres with the build's wheelbase origin.
 */
export function calibrateAxis(r: ReferenceImage, observation: DimensionObservation, start?: number): Partial<ReferenceImage> | null {
  const { a, b, axis, metres } = observation;
  const delta = axis === 'x' ? b.x - a.x : a.y - b.y;
  if (!Number.isFinite(delta) || Math.abs(delta) < 1 || !Number.isFinite(metres) || metres <= 0 ||
      ![a.x, a.y, b.x, b.y].every(Number.isFinite)) return null;
  const s = referenceScales(r), scale = metres / Math.abs(delta);
  const flip = delta < 0, offset: [number, number] = [...r.offset];
  const origin = start ?? (observation.kind === 'height' ? 0 : -metres / 2);
  if (axis === 'x') offset[0] = origin - (a.x - r.width / 2) * scale * (flip ? -1 : 1);
  else offset[1] = origin + (a.y - r.height / 2) * scale * (flip ? -1 : 1);
  return {
    scaleX: axis === 'x' ? scale : s.x, scaleY: axis === 'y' ? scale : s.y,
    flipX: axis === 'x' ? flip : r.flipX, flipY: axis === 'y' ? flip : r.flipY, offset,
    dimensions: [...(r.dimensions ?? []).filter((d) => d.kind !== observation.kind), observation]
  };
}

export interface CalibrationWarning { kind: DimensionKind; references: [string, string]; percent: number; message: string }
/** Compare like landmarks only. Missing evidence is not agreement. Wheelbase/track compare wheel centres.
 * Measurements are recomputed from pixels and CURRENT axis scales, not echoed from the entered dimensions.
 */
export function calibrationConsistency(refs: ReferenceImage[], tolerance = 0.02): CalibrationWarning[] {
  const out: CalibrationWarning[] = [];
  const words: Record<DimensionKind, [string, string]> = { width: ['wider', 'narrower'], height: ['taller', 'shorter'],
    length: ['longer', 'shorter'], wheelbase: ['longer between wheel centres', 'shorter between wheel centres'],
    track: ['wider between wheel centres', 'narrower between wheel centres'] };
  for (let i = 0; i < refs.length; i++) for (let j = i + 1; j < refs.length; j++) {
    const a = refs[i], b = refs[j];
    if (a.view === b.view) continue;
    for (const da of a.dimensions ?? []) {
      const db = b.dimensions?.find((d) => d.kind === da.kind);
      if (!db) continue;
      const measure = (r: ReferenceImage, d: DimensionObservation) => Math.abs(d.b[d.axis] - d.a[d.axis]) * referenceScales(r)[d.axis];
      const av = measure(a, da), bv = measure(b, db);
      if (!(av > 0 && bv > 0)) continue;
      const percent = (av / bv - 1) * 100;
      if (Math.abs(percent) <= tolerance * 100) continue;
      out.push({ kind: da.kind, references: [a.id, b.id], percent,
        message: `${a.view} view ${Math.abs(percent).toFixed(1)}% ${words[da.kind][percent > 0 ? 0 : 1]} than ${b.view} view (${da.kind})` });
    }
  }
  return out;
}

/** Strict, bounded editor metadata normalizer. Invalid evidence/masks are discarded, not made up. */
export function normalizeReferenceMeasurement(r: Partial<ReferenceImage>): Partial<ReferenceImage> {
  const out: Partial<ReferenceImage> = {};
  for (const k of ['scaleX', 'scaleY'] as const) if (typeof r[k] === 'number' && Number.isFinite(r[k]) && r[k]! > 0) out[k] = Math.max(1e-5, r[k]!);
  const point = (p: unknown): p is { x: number; y: number } => !!p && typeof p === 'object' &&
    Number.isFinite((p as { x: number }).x) && Number.isFinite((p as { y: number }).y);
  if (Array.isArray(r.dimensions)) out.dimensions = r.dimensions.filter((d) => d &&
    ['wheelbase', 'length', 'height', 'width', 'track'].includes(d.kind) && ['x', 'y'].includes(d.axis) &&
    point(d.a) && point(d.b) && Number.isFinite(d.metres) && d.metres > 0).slice(0, 10)
    .map((d) => ({ kind: d.kind, axis: d.axis, a: { x: d.a.x, y: d.a.y }, b: { x: d.b.x, y: d.b.y }, metres: d.metres }));
  const rect = (x: unknown): x is PixelRect => Array.isArray(x) && x.length === 4 && x.every((n) => typeof n === 'number' && Number.isFinite(n)) && x[2] > 0 && x[3] > 0;
  if (r.measurementMask && typeof r.measurementMask === 'object') out.measurementMask = {
    ...(rect(r.measurementMask.crop) ? { crop: [...r.measurementMask.crop] as PixelRect } : {}),
    ...(Array.isArray(r.measurementMask.exclude) ? { exclude: r.measurementMask.exclude.filter(rect).slice(0, 100).map((x) => [...x] as PixelRect) } : {})
  };
  return out;
}
