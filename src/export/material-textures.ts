/** Deterministic procedural microdetail. No images, network, random seed or browser canvas required. */
import type { BuiltCar } from '../core/contracts';
import type { MaterialId } from '../core/mesh';
import { materialLook } from '../parts/paint';
import { encodePng } from './png';
import { aoSettings, bakeAmbientOcclusion, bodyAoMeshes } from './ambient-occlusion';
import { rasterUv, type TextureRaster } from './texture-raster';

export type DetailPattern = 'tyre' | 'tyre_slick' | 'grille' | 'reflector' | 'carbon' | 'stitch' | 'flake' | 'pearl' | 'plastic';
const fract = (x: number) => x - Math.floor(x);
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const noise = (x: number, y: number) => {
  let n = Math.imul(x + 1234, 374761393) + Math.imul(y + 5678, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
};
const wave = (v: number) => .5 + .5 * Math.cos(v * Math.PI * 2);

export function detailFor(built: BuiltCar, id: MaterialId): { pattern: DetailPattern; scale: number; strength: number; primary?: boolean } | null {
  if (id === 'rubber_tire') return { pattern: built.design.wheels['tire.type'] === 'slick' ? 'tyre_slick' : 'tyre', scale: 1, strength: .65, primary: true };
  if (id === 'grille_mesh') return { pattern: 'grille', scale: 8, strength: .65 };
  if (id.startsWith('light_')) return { pattern: 'reflector', scale: 1, strength: .4, primary: true };
  if (id === 'interior_seat') return { pattern: 'stitch', scale: 3, strength: .45 };
  if (id === 'trim_black' || id === 'interior' || id === 'rubber') return { pattern: 'plastic', scale: 12, strength: .16 };
  const target = built.meshes.find(m => m.material === id)?.paintTarget;
  const finish = target && built.design.partPaint?.[target]?.finish || built.design.paint['paint.finish'] || 'metallic';
  if (id.startsWith('paintpart_trim_') && !(target && built.design.partPaint?.[target])) return { pattern: 'plastic', scale: 12, strength: .16 };
  const paint = id === 'paint' || id === 'paint2' || id.startsWith('paintpart') || id === 'trim_chrome' && built.design.paint['paint.trim'] === 'body';
  if (id === 'carbon' || paint && finish === 'carbon') return {
    pattern: 'carbon',
    // Body charts occupy only a fraction of UV0; retain millimetre-scale bundles there too.
    scale: built.meshes.some(m => m.material === id && m.paintChart) ? 256 : 16, strength: .3
  };
  if (paint && (finish === 'metallic' || finish === 'pearl')) return { pattern: finish === 'pearl' ? 'pearl' : 'flake', scale: 64, strength: finish === 'pearl' ? .12 : .2 };
  return null;
}

/** OpenGL tangent normals (+green = +V). Wrapped derivatives make all tiles seamless. */
export function proceduralNormal(pattern: DetailPattern, size = 256): TextureRaster {
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    let h = 0;
    switch (pattern) {
      case 'tyre':
      case 'tyre_slick': {
        const tread = Math.abs(v - .5) < .105;
        if (tread) {
          if (pattern !== 'tyre_slick') {
            const grooves = [.425, .475, .525, .575].reduce((s, line) => s + Math.exp(-Math.pow((v - line) / .006, 2)), 0);
            const sipes = Math.pow(wave(u * 48 + Math.abs(v - .5) * 24), 18);
            h = -.7 * grooves - .35 * sipes;
          }
        } else {
          // Raised moulding rings and broken, glyph-like strokes around both sidewalls. No brand text.
          const band = Math.min(Math.abs(v - .28), Math.abs(v - .72));
          const glyph = fract(u * 40), row = fract(v * 110);
          h = .2 * Math.exp(-Math.pow((band - .055) / .005, 2));
          if (band < .028 && glyph > .15 && glyph < .8) h += .23 * (row < .24 || glyph < .3 || glyph > .65 ? 1 : 0);
        }
        h += .015 * noise(x, y);
        break;
      }
      case 'grille': h = .45 * Math.max(Math.pow(wave(u * 8), 14), Math.pow(wave(v * 8), 14)); break;
      case 'reflector': {
        const a = fract(u * 8) - .5, b = fract(v * 8) - .5;
        h = .6 * Math.max(0, 1 - 2 * Math.max(Math.abs(a), Math.abs(b)));
        break;
      }
      case 'carbon': {
        const a = Math.floor(u * 8), b = Math.floor(v * 8), over = (a + b) % 4 < 2;
        h = .2 * Math.sin(Math.PI * fract((over ? u : v) * 8)) + .04 * wave((over ? v : u) * 64);
        break;
      }
      case 'stitch': {
        const seam = Math.min(fract(u * 4), 1 - fract(u * 4));
        h = -.2 * Math.exp(-seam * seam / .001);
        if (seam > .035 && seam < .08) h += .4 * Math.pow(wave(v * 24), 4);
        h += .025 * noise(x, y);
        break;
      }
      case 'flake': h = .12 * noise(x, y); break;
      case 'pearl': h = .05 * noise(x, y) + .025 * wave(u * 16 + v * 8); break;
      case 'plastic': h = .07 * noise(x, y); break;
    }
    height[y * size + x] = h;
  }
  const pixels = new Uint8Array(size * size * 3);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const at = (a: number, b: number) => height[((b + size) % size) * size + (a + size) % size];
    const nx = (at(x - 1, y) - at(x + 1, y)) * 2, ny = (at(x, y - 1) - at(x, y + 1)) * 2;
    const length = Math.hypot(nx, ny, 1), i = (y * size + x) * 3;
    pixels[i] = Math.round(127.5 + nx / length * 127.5);
    pixels[i + 1] = Math.round(127.5 + ny / length * 127.5);
    pixels[i + 2] = Math.round(127.5 + 127.5 / length);
  }
  return { size, pixels, channels: 3 };
}

export function lampGlow(size = 256): TextureRaster {
  const pixels = new Uint8Array(size * size * 3);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = fract(x / size * 8) - .5, v = fract(y / size * 8) - .5;
    const intensity = Math.round(255 * (.18 + .82 * Math.exp(-6 * (u * u + v * v))));
    pixels.fill(intensity, (y * size + x) * 3, (y * size + x) * 3 + 3);
  }
  return { size, pixels, channels: 3 };
}

/** Distance to the actual pane silhouette in existing UVs, not a rectangle around the whole atlas. */
export function glassTexture(built: BuiltCar, id: MaterialId, size = 512): TextureRaster {
  const mask = new Uint8Array(size * size);
  for (const m of built.meshes.filter(m => m.material === id)) rasterUv(m, size, i => { mask[i] = 1; });
  const distance = Float32Array.from(mask, v => v ? size : 0);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x;
    distance[i] = Math.min(distance[i], x ? distance[i - 1] + 1 : 1, y ? distance[i - size] + 1 : 1);
  }
  for (let y = size - 1; y >= 0; y--) for (let x = size - 1; x >= 0; x--) {
    const i = y * size + x;
    distance[i] = Math.min(distance[i], x + 1 < size ? distance[i + 1] + 1 : 1, y + 1 < size ? distance[i + size] + 1 : 1);
  }
  const look = materialLook(id, built.design.paint, built.design.partPaint), pixels = new Uint8Array(size * size * 4);
  for (let i = 0; i < distance.length; i++) {
    const d = distance[i] / (size / 512), x = i % size, y = Math.floor(i / size);
    const frit = d < 1.5 || d < 3.5 && (x % 3 === 0 && y % 3 === 0);
    const edge = clamp((d - 1.5) / 6), tint = .45 + .55 * edge;
    for (let c = 0; c < 3; c++) pixels[i * 4 + c] = Math.round(255 * (frit ? .008 : look.color[c] * tint));
    pixels[i * 4 + 3] = Math.round(255 * (frit ? 1 : look.opacity + (1 - edge) * .18));
  }
  return { size, pixels, channels: 4 };
}

/** Body-space dirt mask and sparse exposed-metal scratches in the same non-mirrored body charts. */
export function wearTextures(built: BuiltCar, size = 1024): { dirt: TextureRaster; scratches: TextureRaster } {
  const dirt = new Uint8Array(size * size * 3), scratches = new Uint8Array(size * size * 3);
  for (const m of bodyAoMeshes(built)) rasterUv(m, size, (i, a, b, c, wa, wb, wc) => {
    const z = m.positions[a * 3 + 2] * wa + m.positions[b * 3 + 2] * wb + m.positions[c * 3 + 2] * wc;
    const x = i % size, y = Math.floor(i / size), n = noise(Math.floor(x / 3), Math.floor(y / 3));
    const grime = clamp((.85 - z) / .65) * (.3 + .7 * n);
    const scratch = fract((x + y * .37) / (size / 95)) < .055 && n > .45 ? .8 : 0;
    dirt.fill(Math.round(grime * 255), i * 3, i * 3 + 3);
    scratches.fill(Math.round(scratch * 255), i * 3, i * 3 + 3);
  });
  return { dirt: { size, pixels: dirt, channels: 3 }, scratches: { size, pixels: scratches, channels: 3 } };
}

export function hasBodyTexture(built: BuiltCar, id: MaterialId): boolean {
  return bodyAoMeshes(built).some(m => m.material === id);
}

export interface BakedMaterialTextures {
  files: Record<string, Uint8Array>;
  /** Raw, bottom-up rasters also usable for preview/diagnostics. Keys are vehicle-relative filenames. */
  rasters: Record<string, TextureRaster>;
}

export function bakeMaterialTextures(built: BuiltCar): BakedMaterialTextures {
  const rasters: Record<string, TextureRaster> = {};
  const high = built.design.exportQuality === 'high' || built.design.paint['paint.aoQuality'] === 'high';
  const ids = new Set([...built.meshes, ...built.engineVariants.flatMap(v => v.meshes)].map(m => m.material));
  for (const id of ids) {
    const detail = detailFor(built, id);
    if (detail) {
      const file = `${detail.pattern}.normal.png`;
      rasters[file] ??= proceduralNormal(detail.pattern, detail.primary && id === 'rubber_tire' ? high ? 1024 : 512 : 256);
      if (id === 'grille_mesh') {
        const normal = rasters[file], pixels = new Uint8Array(normal.size * normal.size * 3);
        for (let y = 0; y < normal.size; y++) for (let x = 0; x < normal.size; x++) {
          const shade = 45 + 210 * Math.max(Math.pow(wave(x / normal.size * 8), 8), Math.pow(wave(y / normal.size * 8), 8));
          pixels.fill(Math.round(shade), (y * normal.size + x) * 3, (y * normal.size + x) * 3 + 3);
        }
        rasters['grille_ao.data.png'] = { size: normal.size, pixels, channels: 3 };
      }
    }
    if (id === 'glass' || id === 'glass_tinted') rasters[`${id}.color.png`] = glassTexture(built, id, high ? 1024 : 512);
    if (id.startsWith('light_')) rasters['lamp_glow.color.png'] ??= lampGlow();
  }
  const ao = bakeAmbientOcclusion(built);
  if (ao) rasters['body_ao.data.png'] = ao;
  if (bodyAoMeshes(built).length) {
    const wear = wearTextures(built, aoSettings(built)?.size ?? 1024);
    rasters['body_scratches.data.png'] = wear.scratches;
    if (Number(built.design.paint['paint.grime'] ?? 0) > 0) rasters['body_dirt.data.png'] = wear.dirt;
  }
  const files: Record<string, Uint8Array> = {};
  for (const [name, r] of Object.entries(rasters)) files[name] = encodePng(r.size, r.size, r.pixels, undefined, r.channels, true);
  return { files, rasters };
}
