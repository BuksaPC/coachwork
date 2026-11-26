import type { TextureRaster } from './texture-raster';
import { rasterPaint } from '../parts/paint-texture';
import type { BuiltCar } from '../core/contracts';
import { computeNormals, meshBounds, type MaterialId, type MeshData } from '../core/mesh';
import { materialLook } from '../parts';
import { encodePng } from './png';

/** Larger 16:9 selector thumbnail, supersampled before PNG encoding. */
export const PREVIEW_W = 500;
export const PREVIEW_H = 281;

/**
 * Software rasteriser: z-buffer, Gouraud lambert shading, sky gradient, 3/4 front view (camera front-left, above).
 * Opaque meshes first, then translucent ones blended without depth write. Returns PNG bytes.
 */
export function renderPreview(built: BuiltCar, width = PREVIEW_W, height = PREVIEW_H, view?: [number, number, number], rasters?: Record<string, TextureRaster>, light?: [number, number, number]): Uint8Array {
  const scale = width * height <= 600000 ? 2 : 1;
  const hi = renderPreviewRgb(built.meshes, built.design.paint, width * scale, height * scale, view, built.design, rasters, light);
  if (scale === 1) return encodePng(width, height, hi);
  const rgb = new Uint8Array(width * height * 3);
  for (let y=0;y<height;y++) for(let x=0;x<width;x++) for(let c=0;c<3;c++) {
    const k=((y*2)*width*2+x*2)*3+c;
    rgb[(y*width+x)*3+c]=Math.round((hi[k]+hi[k+3]+hi[k+width*6]+hi[k+width*6+3])/4);
  }
  return encodePng(width, height, rgb);
}

export function renderPreviewRgb(meshes: MeshData[], paint: BuiltCar['design']['paint'], W: number, H: number, view: [number, number, number] = [0.75, -1, 0.42], design?: BuiltCar['design'], rasters?: Record<string, TextureRaster>, lightDir: [number, number, number] = [0.4, -0.5, 0.8]): Uint8Array {
  const texture = design?.artwork?.layers.length ? rasterPaint(design, meshes, 1024) : null;
  const linear = (c: number) => c <= .04045 ? c / 12.92 : Math.pow((c + .055) / 1.055, 2.4);
  const img = new Float32Array(W * H * 3);
  // sky gradient + ground tone
  for (let y = 0; y < H; y++) {
    const t = y / (H - 1);
    const horizon = 0.62;
    const c = t < horizon ? [0.45 + 0.35 * (t / horizon), 0.62 + 0.25 * (t / horizon), 0.85 + 0.1 * (t / horizon)] : [0.32 - 0.1 * ((t - horizon) / (1 - horizon)), 0.34 - 0.1 * ((t - horizon) / (1 - horizon)), 0.36 - 0.1 * ((t - horizon) / (1 - horizon))];
    for (let x = 0; x < W; x++) img.set(c, (y * W + x) * 3);
  }
  if (meshes.length === 0) return toBytes(img);
  const { min, max } = meshBounds(meshes);
  const cx = (min[0] + max[0]) / 2,
    cy = (min[1] + max[1]) / 2,
    cz = (min[2] + max[2]) / 2;
  const radius = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2 || 1;
  // camera direction: from front (-y), left (+x), above
  const az = (-35 * Math.PI) / 180 + Math.PI; // yaw measured so the camera sits at -y, +x
  void az;
  const dir: [number, number, number] = norm(view);
  const fov = (28 * Math.PI) / 180;
  const dist = (radius / Math.sin(fov / 2)) * 0.62;
  const eye: [number, number, number] = [cx + dir[0] * dist, cy + dir[1] * dist, cz + dir[2] * dist];
  const fwd = norm([cx - eye[0], cy - eye[1], cz - eye[2]]);
  const right = norm(cross(fwd, [0, 0, 1]));
  const up = cross(right, fwd);
  const f = 1 / Math.tan(fov / 2);
  const aspect = W / H;
  const light = norm(lightDir);
  const zbuf = new Float32Array(W * H).fill(Infinity);

  // Keep legacy non-blueprint export previews byte-identical. Blueprint fitting
  // uses close, millimetre-spaced layers that need perspective-correct depth.
  const exactDepth = design?.body.blueprint?.enabled === true;
  const order = [...meshes].sort((a, b) => Number(materialLook(a.material, paint, design?.partPaint).opacity < 1) - Number(materialLook(b.material, paint, design?.partPaint).opacity < 1));
  const lookCache = new Map<MaterialId, ReturnType<typeof materialLook>>();
  for (const m of order) {
    let look = lookCache.get(m.material);
    if (!look) lookCache.set(m.material, (look = materialLook(m.material, paint, design?.partPaint)));
    const alpha = look.opacity;
    const ao = m.paintChart ? rasters?.['body_ao.data.png'] : undefined;
    const glass = m.material === 'glass' || m.material === 'glass_tinted' ? rasters?.[`${m.material}.color.png`] : undefined;
    const dirt = m.paintChart ? rasters?.['body_dirt.data.png'] : undefined;
    const p = m.positions;
    const nv = p.length / 3;
    const n = m.normals ?? computeNormals(m);
    const sx = new Float32Array(nv),
      sy = new Float32Array(nv),
      sz = new Float32Array(nv),
      shade = new Float32Array(nv);
    for (let i = 0; i < nv; i++) {
      const dx = p[i * 3] - eye[0],
        dy = p[i * 3 + 1] - eye[1],
        dz = p[i * 3 + 2] - eye[2];
      const xc = dx * right[0] + dy * right[1] + dz * right[2];
      const yc = dx * up[0] + dy * up[1] + dz * up[2];
      const zc = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
      const iz = 1 / Math.max(zc, 1e-4);
      sx[i] = (xc * f * iz / aspect * 0.5 + 0.5) * W;
      sy[i] = (0.5 - yc * f * iz * 0.5) * H;
      sz[i] = zc;
      const d = n[i * 3] * light[0] + n[i * 3 + 1] * light[1] + n[i * 3 + 2] * light[2];
      const hemi = 0.5 + 0.5 * n[i * 3 + 2];
      shade[i] = 0.25 * hemi + 0.8 * Math.max(0, d) + 0.1;
    }
    const idx = m.indices;
    const [lr, lg, lb] = look.color.map(linear);
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t],
        b = idx[t + 1],
        c = idx[t + 2];
      if (sz[a] <= 0.01 || sz[b] <= 0.01 || sz[c] <= 0.01) continue;
      const area = (sx[b] - sx[a]) * (sy[c] - sy[a]) - (sx[c] - sx[a]) * (sy[b] - sy[a]);
      if (alpha >= 1 && area >= 0) continue; // back-face (y is down on screen, so CCW from outside has negative area)
      if (area === 0) continue;
      const minX = Math.max(0, Math.floor(Math.min(sx[a], sx[b], sx[c])));
      const maxX = Math.min(W - 1, Math.ceil(Math.max(sx[a], sx[b], sx[c])));
      const minY = Math.max(0, Math.floor(Math.min(sy[a], sy[b], sy[c])));
      const maxY = Math.min(H - 1, Math.ceil(Math.max(sy[a], sy[b], sy[c])));
      const inv = 1 / area;
      for (let y = minY; y <= maxY; y++) {
        const py = y + 0.5;
        for (let x = minX; x <= maxX; x++) {
          const px = x + 0.5;
          const w0 = ((sx[b] - px) * (sy[c] - py) - (sx[c] - px) * (sy[b] - py)) * inv;
          const w1 = ((sx[c] - px) * (sy[a] - py) - (sx[a] - px) * (sy[c] - py)) * inv;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          // Screen barycentrics interpolate reciprocal camera depth, not camera z.
          // Linear z can put a grille behind more densely tessellated bodywork
          // even when every backing vertex is in front of the skin.
          const z = exactDepth ? 1 / (w0 / sz[a] + w1 / sz[b] + w2 / sz[c]) : w0 * sz[a] + w1 * sz[b] + w2 * sz[c];
          const o = y * W + x;
          if (z >= zbuf[o]) continue;
          const s = w0 * shade[a] + w1 * shade[b] + w2 * shade[c];
          const k = o * 3;
          let cr = lr, cg = lg, cb = lb, pixelAlpha = alpha;
          if (m.uvs && (texture && m.paintChart || ao || glass || dirt)) {
            const q0 = w0 / sz[a], q1 = w1 / sz[b], q2 = w2 / sz[c], q = q0 + q1 + q2;
            const u = (q0 * m.uvs[a * 2] + q1 * m.uvs[b * 2] + q2 * m.uvs[c * 2]) / q;
            const v = (q0 * m.uvs[a * 2 + 1] + q1 * m.uvs[b * 2 + 1] + q2 * m.uvs[c * 2 + 1]) / q;
            const texel = (size: number, channels: number) => (Math.max(0, Math.min(size - 1, Math.floor(v * size))) * size + Math.max(0, Math.min(size - 1, Math.floor(u * size)))) * channels;
            if (texture && m.paintChart) {
              const ti = texel(texture.size, 3);
              cr = linear(texture.rgb[ti] / 255); cg = linear(texture.rgb[ti + 1] / 255); cb = linear(texture.rgb[ti + 2] / 255);
            }
            if (glass) {
              const ti = texel(glass.size, 4);
              cr = linear(glass.pixels[ti] / 255); cg = linear(glass.pixels[ti + 1] / 255); cb = linear(glass.pixels[ti + 2] / 255);
              pixelAlpha = glass.pixels[ti + 3] / 255;
            }
            if (ao) {
              const occlusion = ao.pixels[texel(ao.size, 3)] / 255;
              cr *= occlusion; cg *= occlusion; cb *= occlusion;
            }
            if (dirt) {
              const amount = dirt.pixels[texel(dirt.size, 3)] / 255 * Number(paint['paint.grime'] ?? 0);
              cr = cr * (1 - amount) + linear(.12) * amount;
              cg = cg * (1 - amount) + linear(.095) * amount;
              cb = cb * (1 - amount) + linear(.065) * amount;
            }
          }
          if (pixelAlpha >= 1) {
            zbuf[o] = z;
            img[k] = cr * s;
            img[k + 1] = cg * s;
            img[k + 2] = cb * s;
          } else {
            img[k] = img[k] * (1 - pixelAlpha) + cr * s * pixelAlpha;
            img[k + 1] = img[k + 1] * (1 - pixelAlpha) + cg * s * pixelAlpha;
            img[k + 2] = img[k + 2] * (1 - pixelAlpha) + cb * s * pixelAlpha;
          }
        }
      }
    }
  }
  return toBytes(img);
}

function toBytes(img: Float32Array): Uint8Array {
  const out = new Uint8Array(img.length);
  for (let i = 0; i < img.length; i++) out[i] = Math.max(0, Math.min(255, Math.round(Math.pow(Math.min(1, Math.max(0, img[i])), 1 / 2.2) * 255)));
  return out;
}

function norm(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
function cross(a: number[], b: number[]): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
