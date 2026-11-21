import type { MeshData } from '../core/mesh';

/** Texture rows follow UVs (bottom-up); encodePng(..., flipY=true) writes conventional PNG rows. */
export interface TextureRaster {
  size: number;
  pixels: Uint8Array;
  channels: 3 | 4;
}

/** Rasterise existing UV0 without moving charts or touching the source mesh. */
export function rasterUv(mesh: MeshData, size: number, pixel: (index: number, a: number, b: number, c: number, wa: number, wb: number, wc: number) => void): void {
  const uv = mesh.uvs;
  if (!uv) return;
  const ix = mesh.indices;
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t], b = ix[t + 1], c = ix[t + 2];
    const ax = uv[a * 2] * size, ay = uv[a * 2 + 1] * size;
    const bx = uv[b * 2] * size, by = uv[b * 2 + 1] * size;
    const cx = uv[c * 2] * size, cy = uv[c * 2 + 1] * size;
    const det = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (!Number.isFinite(det) || Math.abs(det) < 1e-10) continue;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(size - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(size - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const wb = ((x + .5 - ax) * (cy - ay) - (y + .5 - ay) * (cx - ax)) / det;
      const wc = ((bx - ax) * (y + .5 - ay) - (by - ay) * (x + .5 - ax)) / det;
      const wa = 1 - wb - wc;
      if (wa >= -1e-6 && wb >= -1e-6 && wc >= -1e-6) pixel(y * size + x, a, b, c, wa, wb, wc);
    }
  }
}

/** Extrude covered pixels into padding, never across an occupied chart. Prevents white mip/filter seams. */
export function dilate(pixels: Uint8Array, mask: Uint8Array, size: number, channels: number, steps: number): void {
  for (let step = 0; step < steps; step++) {
    const previous = mask.slice();
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x;
      if (previous[i]) continue;
      const source = x > 0 && previous[i - 1] ? i - 1
        : x + 1 < size && previous[i + 1] ? i + 1
          : y > 0 && previous[i - size] ? i - size
            : y + 1 < size && previous[i + size] ? i + size : -1;
      if (source < 0) continue;
      for (let k = 0; k < channels; k++) pixels[i * channels + k] = pixels[source * channels + k];
      mask[i] = 1;
    }
  }
}
