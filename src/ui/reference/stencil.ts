/**
 * Blueprint stencils: a reference image used as a background to draw over. Pure helpers (downscaling and the two-point
 * calibration); the stencil is an ordinary design reference (design.references), so it persists with the design and is
 * never exported.
 */
import type { CarDesign, ReferenceImage, ReferenceView } from '../../core/design';
import { referenceScales } from '../../core/reference-calibration';
import { addReference, newReference } from './reference';

export const STENCIL_MAX_PX = 2048;

/** Size after downscaling so the longer side is at most `max` (never upscales). */
export function fitSize(w: number, h: number, max = STENCIL_MAX_PX): { width: number; height: number } {
  const k = Math.min(1, max / Math.max(w, h, 1));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

/** Reads a PNG / JPEG file, downscaling to at most STENCIL_MAX_PX on the longer side (JPEG stays JPEG). Browser only. */
export async function readStencilFile(file: File): Promise<{ dataUrl: string; width: number; height: number }> {
  if (!/^image\/(png|jpe?g)$/.test(file.type)) throw new Error('Only PNG or JPEG images can be used as a stencil.');
  const src = await new Promise<string>((res, rej) => { const fr = new FileReader(); fr.onerror = () => rej(new Error('Could not read the file.')); fr.onload = () => res(String(fr.result)); fr.readAsDataURL(file); });
  const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Not a valid image.')); i.src = src; });
  const { width, height } = fitSize(img.naturalWidth, img.naturalHeight);
  if (width === img.naturalWidth && height === img.naturalHeight) return { dataUrl: src, width, height };
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  const ctx = c.getContext('2d');
  if (!ctx) return { dataUrl: src, width: img.naturalWidth, height: img.naturalHeight };
  ctx.drawImage(img, 0, 0, width, height);
  return { dataUrl: c.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.9), width, height };
}

/** The stencil shown for a view: the first visible reference of that view (what the editors draw). */
export const stencilOf = (refs: ReferenceImage[] | undefined, view: ReferenceView): ReferenceImage | undefined => (refs ?? []).find((r) => r.view === view && r.visible);

/** Adds an image as the view's stencil; earlier pictures of that view are hidden, not deleted. */
export function addStencil(d: CarDesign, view: ReferenceView, img: { name: string; dataUrl: string; width: number; height: number }, id: string): CarDesign {
  const hidden = { ...d, references: (d.references ?? []).map((r) => (r.view === view && r.visible ? { ...r, visible: false } : r)) };
  return addReference(hidden, { ...newReference({ ...img, view }, id), opacity: 0.45, front: false });
}

/**
 * Two clicks on the stencil (plane coordinates, where they currently appear) that are `metres` apart in the real car:
 * scales the picture uniformly about the first point so the pair ends up exactly `metres` apart, the first point staying put.
 * The distance is taken along the horizontal axis (vertical in the top view) so slightly tilted clicks do not skew it;
 * null when the points are too close or the distance is not positive.
 */
export function calibrateStencil(r: ReferenceImage, a: { h: number; v: number }, b: { h: number; v: number }, metres: number): Partial<ReferenceImage> | null {
  if (!(metres > 0) || ![a.h, a.v, b.h, b.v].every(Number.isFinite)) return null;
  const s = referenceScales(r), fx = r.flipX ? -1 : 1, fy = r.flipY ? -1 : 1;
  const px = (p: { h: number; v: number }) => ({ x: r.width / 2 + (p.h - r.offset[0]) / (s.x * fx), y: r.height / 2 + (r.offset[1] - p.v) / (s.y * fy) });
  const pa = px(a), pb = px(b);
  const along = r.view === 'top' ? Math.abs(pb.y - pa.y) : Math.abs(pb.x - pa.x);
  if (along < 2) return null;
  const k = metres / along;
  return { scale: k, scaleX: k, scaleY: k, offset: [a.h - (pa.x - r.width / 2) * k * fx, a.v + (pa.y - r.height / 2) * k * fy] };
}
