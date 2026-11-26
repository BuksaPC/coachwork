/** Pixel data of reference images for snapping and tracing (browser only): decoded once per image and kept. */
import type { ReferenceImage } from '../../core/design';
import { toGray, type Gray } from './image-trace';

const done = new Map<string, Gray | null>();
const pending = new Map<string, Promise<Gray | null>>();
const keyOf = (r: ReferenceImage) => `${r.id}:${r.dataUrl.length}:${r.dataUrl.slice(-24)}`;

/** The grey pixels of an image if they were already loaded. */
export const cachedGray = (r: ReferenceImage): Gray | null | undefined => done.get(keyOf(r));

export function loadGray(r: ReferenceImage): Promise<Gray | null> {
  const k = keyOf(r);
  if (done.has(k)) return Promise.resolve(done.get(k)!);
  let p = pending.get(k);
  if (!p) {
    p = new Promise<Gray | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = img.naturalWidth; c.height = img.naturalHeight;
          const ctx = c.getContext('2d', { willReadFrequently: true })!;
          ctx.drawImage(img, 0, 0);
          resolve(toGray(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height));
        } catch { resolve(null); }
      };
      img.onerror = () => resolve(null);
      img.src = r.dataUrl;
    }).then((g) => { done.set(k, g); pending.delete(k); return g; });
    pending.set(k, p);
  }
  return p;
}
