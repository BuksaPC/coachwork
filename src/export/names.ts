import type { MaterialId } from '../core/mesh';

/** Material name used for mapTo / Collada material symbol / materials.json key. */
export function materialName(prefix: string, id: MaterialId): string {
  return `${prefix}_${id}`;
}

/** Light materials get a second, emissive "_on" variant the BeamNG module can swap in when the lights are lit. */
export const LIGHT_MATERIALS: ReadonlySet<MaterialId> = new Set<MaterialId>(['light_head', 'light_tail', 'light_indicator', 'light_reverse']);

export function xmlEscape(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c] as string);
}

/** Deterministic RFC-4122-shaped id from a string (BeamNG persistentId). Not cryptographic. */
export function stableUuid(seed: string): string {
  const out: number[] = [];
  let h1 = 0x811c9dc5,
    h2 = 0x01000193 ^ 0x5bd1e995;
  for (let round = 0; round < 4; round++) {
    for (let i = 0; i < seed.length; i++) {
      h1 = Math.imul(h1 ^ seed.charCodeAt(i), 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (seed.charCodeAt(i) + round), 0x85ebca6b) >>> 0;
    }
    out.push(h1 & 255, (h1 >>> 8) & 255, (h1 >>> 16) & 255, h1 >>> 24, h2 & 255, (h2 >>> 8) & 255, (h2 >>> 16) & 255, h2 >>> 24);
    h1 = Math.imul(h1 ^ round, 0xc2b2ae35) >>> 0;
  }
  out[6] = (out[6] & 0x0f) | 0x40;
  out[8] = (out[8] & 0x3f) | 0x80;
  const hex = out.slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Rounded number to string (positions to 0.01 mm, normals/uvs to 1e-5) without exponent noise. */
export function num(v: number, scale = 100000): string {
  const r = Math.round(v * scale) / scale;
  return r === 0 ? '0' : String(r);
}
