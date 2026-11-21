/** Deterministic software paint rasterizer shared by WebGL, worker export and Node tests. */
import type { CarDesign } from '../core/design';
import type { MeshData } from '../core/mesh';
import type { PaintLayer, PaintPoint } from './paint-design';
import { hexToRgb, materialLook, paintLook } from './paint';
import type { PaintRect } from './paint-meshes';
// 5x7 signwriter glyphs, no OS fonts or DOM dependency (export matches the editor).
const GLYPHS: Record<string, string> = Object.fromEntries([
  'A:01110/10001/10001/11111/10001/10001/10001', 'B:11110/10001/10001/11110/10001/10001/11110', 'C:01111/10000/10000/10000/10000/10000/01111', 'D:11110/10001/10001/10001/10001/10001/11110', 'E:11111/10000/10000/11110/10000/10000/11111', 'F:11111/10000/10000/11110/10000/10000/10000', 'G:01111/10000/10000/10111/10001/10001/01111', 'H:10001/10001/10001/11111/10001/10001/10001', 'I:11111/00100/00100/00100/00100/00100/11111', 'J:00111/00010/00010/00010/10010/10010/01100', 'K:10001/10010/10100/11000/10100/10010/10001', 'L:10000/10000/10000/10000/10000/10000/11111', 'M:10001/11011/10101/10101/10001/10001/10001', 'N:10001/11001/10101/10011/10001/10001/10001', 'O:01110/10001/10001/10001/10001/10001/01110', 'P:11110/10001/10001/11110/10000/10000/10000', 'Q:01110/10001/10001/10001/10101/10010/01101', 'R:11110/10001/10001/11110/10100/10010/10001', 'S:01111/10000/10000/01110/00001/00001/11110', 'T:11111/00100/00100/00100/00100/00100/00100', 'U:10001/10001/10001/10001/10001/10001/01110', 'V:10001/10001/10001/10001/10001/01010/00100', 'W:10001/10001/10001/10101/10101/11011/10001', 'X:10001/10001/01010/00100/01010/10001/10001', 'Y:10001/10001/01010/00100/00100/00100/00100', 'Z:11111/00001/00010/00100/01000/10000/11111', '0:01110/10001/10011/10101/11001/10001/01110', '1:00100/01100/00100/00100/00100/00100/01110', '2:01110/10001/00001/00010/00100/01000/11111', '3:11110/00001/00001/01110/00001/00001/11110', '4:00010/00110/01010/10010/11111/00010/00010', '5:11111/10000/10000/11110/00001/00001/11110', '6:01110/10000/10000/11110/10001/10001/01110', '7:11111/00001/00010/00100/01000/01000/01000', '8:01110/10001/10001/01110/10001/10001/01110', '9:01110/10001/10001/01111/00001/00001/01110', '-:00000/00000/00000/11111/00000/00000/00000', '.:00000/00000/00000/00000/00000/00110/00110', ' :00000/00000/00000/00000/00000/00000/00000'
].map(s => { const [c, b] = s.split(':'); return [c, b.replaceAll('/', '')]; }));
export interface PaintTexture {
  size: number;
  rgb: Uint8Array;
  exportRgb: Uint8Array;
  palette: Uint8Array;
}
export function paintCharts(meshes: MeshData[]): Map<string, {
  rect: PaintRect;
  mesh: MeshData;
}> {
  return new Map(meshes.filter(m => m.paintTarget && m.paintChart).map(m => [m.paintTarget!, { rect: m.paintChart!, mesh: m }]));
}
export function artworkTargets(layer: PaintLayer, targets: string[]): {
  target: string;
  flip: boolean;
}[] {
  const out = [{ target: layer.target, flip: false }];
  if (layer.mirror) {
    const twin = layer.target.replace(/(L|R)$/, c => c === 'L' ? 'R' : 'L');
    if (twin === layer.target || targets.includes(twin))
      out.push({ target: twin, flip: true });
  }
  return out;
}
const distance = (x: number, y: number, a: PaintPoint, b: PaintPoint) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
};
type PaintSegment = [PaintPoint, PaintPoint];
function sample(l: PaintLayer, x: number, y: number, nearby?: PaintSegment[]): [
  number,
  number,
  number,
  number
] {
  const c = hexToRgb(l.color), p = l.points[0] ?? [.5, .5];
  if (l.kind === 'fill')
    return [...c, l.opacity];
  if (l.kind === 'text' || l.kind === 'image') {
    const a = l.rotation * Math.PI / 180, dx = x - p[0], dy = y - p[1];
    const u = (dx * Math.cos(a) + dy * Math.sin(a)) / l.scale[0] + .5;
    const v = (-dx * Math.sin(a) + dy * Math.cos(a)) / l.scale[1] + .5;
    if (u < 0 || v < 0 || u >= 1 || v >= 1)
      return [...c, 0];
    if (l.kind === 'image' && l.image) {
      const im = l.image, k = (Math.min(im.height - 1, Math.floor((1 - v) * im.height)) * im.width + Math.floor(u * im.width)) * 4;
      return [im.rgba[k] / 255, im.rgba[k + 1] / 255, im.rgba[k + 2] / 255, im.rgba[k + 3] / 255 * l.opacity];
    }
    const text = (l.text ?? '').toUpperCase(), col = Math.floor(u * Math.max(1, text.length) * 6), row = Math.min(6, Math.floor((1 - v) * 7));
    const glyph = GLYPHS[text[Math.floor(col / 6)]] ?? GLYPHS[' '];
    return [...c, col % 6 < 5 && glyph[row * 5 + col % 6] === '1' ? l.opacity : 0];
  }
  let d = Infinity;
  const pts = l.kind === 'line' ? [l.points[0], l.points[l.points.length - 1]].filter(Boolean) : l.points;
  if (pts.length === 1)
    d = Math.hypot(x - p[0], y - p[1]);
  if (nearby) {
    for (const [a,b] of nearby) d = Math.min(d,distance(x,y,a,b));
  } else {
    for (let i = 1; i < pts.length; i++) d = Math.min(d,distance(x,y,pts[i-1],pts[i]));
  }
  const r = l.size / 2, coverage = Math.max(0, Math.min(1, (r - d) / Math.max(r * (1 - l.hardness), 1e-6)));
  return [...c, coverage * l.opacity];
}
/** A small spatial index prevents long editable strokes from costing pixels × all path segments. */
function sampler(layer: PaintLayer): (x:number,y:number)=>[number,number,number,number] {
  if (!['brush','eraser','line'].includes(layer.kind) || layer.points.length<2) return (x,y)=>sample(layer,x,y);
  const grid=new Map<number,PaintSegment[]>(),n=16,r=layer.size/2;
  const points=layer.kind==='line'?[layer.points[0],layer.points[layer.points.length-1]]:layer.points;
  const cell=(v:number)=>Math.max(0,Math.min(n-1,Math.floor(v*n)));
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i],x0=cell(Math.min(a[0],b[0])-r),x1=cell(Math.max(a[0],b[0])+r),y0=cell(Math.min(a[1],b[1])-r),y1=cell(Math.max(a[1],b[1])+r);
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
      const key=y*n+x,segments=grid.get(key)??[];segments.push([a,b]);grid.set(key,segments);
    }
  }
  return (x,y)=>sample(layer,x,y,grid.get(cell(y)*n+cell(x))??[]);
}
export function rasterPaint(design: CarDesign, meshes: MeshData[], size = 1024): PaintTexture {
  const charts = paintCharts(meshes), ink = new Uint8Array(size * size * 4);
  const visit = (r: PaintRect, fn: (k: number, x: number, y: number) => void) => {
    // Extruded chart borders prevent mip/anisotropic filtering from sampling neighbouring panels.
    const pad = .02 / 8;
    for (let y = Math.max(0, Math.floor((r[1] - pad) * size)); y < Math.min(size, Math.ceil((r[1] + r[3] + pad) * size)); y++)
      for (let x = Math.max(0, Math.floor((r[0] - pad) * size)); x < Math.min(size, Math.ceil((r[0] + r[2] + pad) * size)); x++)
        fn(y * size + x, Math.max(0, Math.min(1, ((x + .5) / size - r[0]) / r[2])), Math.max(0, Math.min(1, ((y + .5) / size - r[1]) / r[3])));
  };
  for (const l of design.artwork?.layers ?? []) {
    const at=sampler(l);
    for (const copy of artworkTargets(l, [...charts.keys()])) {
      const chart = charts.get(copy.target);
      if (!chart || copy.flip && copy.target === l.target)
        continue;
      const reflectHere = l.mirror && !/(L|R)$/.test(l.target);
      visit(chart.rect, (k, x, y) => {
        let inkSample = at(x, copy.flip ? 1 - y : y);
        if (reflectHere) {
          const mirrored = at(x, 1 - y);
          if (mirrored[3] > inkSample[3])
            inkSample = mirrored;
        }
        const [r, g, b, a] = inkSample;
        if (!a)
          return;
        const i = k * 4, old = ink[i + 3] / 255;
        if (l.kind === 'eraser') {
          ink[i + 3] = Math.round(old * (1 - a) * 255);
          return;
        }
        const alpha = a + old * (1 - a);
        for (const [j, v] of [r, g, b].entries())
          ink[i + j] = Math.round((v * a + ink[i + j] / 255 * old * (1 - a)) / alpha * 255);
        ink[i + 3] = Math.round(alpha * 255);
      });
    }
  }
  const rgb = new Uint8Array(size * size * 3).fill(255), exportRgb = new Uint8Array(rgb), palette = new Uint8Array(size * size * 4);
  const bases = new Map<MeshData, {
    color: number[];
    fixed: boolean;
    channel: number;
  }>();
  for (const m of meshes) {
    const override = design.partPaint?.[m.paintTarget!];
    const look = override ? paintLook(hexToRgb(override.color), override.finish) : materialLook(m.material, design.paint, design.partPaint);
    bases.set(m, { color: look.color.map(c => Math.round(c * 255)), fixed: !!override || m.material === 'trim_black' || m.material.startsWith('paintpart_trim_'), channel: m.material === 'paint2' || m.material.startsWith('paintpart2_') ? 1 : 0 });
  }
  const basePixel = (k: number, mesh: MeshData) => {
    const { color, fixed, channel } = bases.get(mesh)!;
    for (let j = 0; j < 3; j++) {
      rgb[k * 3 + j] = color[j];
      exportRgb[k * 3 + j] = fixed ? rgb[k * 3 + j] : 255;
    }
    palette[k * 4] = 0;
    palette[k * 4 + 1] = 0;
    palette[k * 4 + 2] = 0;
    palette[k * 4 + channel] = 255;
    palette[k * 4 + 3] = fixed ? 0 : 255;
  };
  for (const { rect, mesh } of charts.values())
    visit(rect, k => basePixel(k, mesh));
  // Chart regions can contain both painted skin and black lower trim. Rasterize their actual UV triangles
  // before compositing ink, so a shared target does not turn its unpainted areas into the wrong base colour.
  for (const m of meshes) {
    if (!m.paintChart || !m.uvs)
      continue;
    const uv = m.uvs;
    for (let t = 0; t < m.indices.length; t += 3) {
      const a = m.indices[t] * 2, b = m.indices[t + 1] * 2, c = m.indices[t + 2] * 2;
      const ax = uv[a] * size, ay = uv[a + 1] * size, bx = uv[b] * size, by = uv[b + 1] * size, cx = uv[c] * size, cy = uv[c + 1] * size;
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(area) < 1e-8)
        continue;
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(size - 1, Math.ceil(Math.max(ax, bx, cx)));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(size - 1, Math.ceil(Math.max(ay, by, cy)));
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const px = x + .5, py = y + .5, w0 = ((bx - px) * (cy - py) - (cx - px) * (by - py)) / area, w1 = ((cx - px) * (ay - py) - (ax - px) * (cy - py)) / area;
          if (w0 >= -1e-5 && w1 >= -1e-5 && w0 + w1 <= 1.00001)
            basePixel(y * size + x, m);
        }
    }
  }
  for (const { rect } of charts.values())
    visit(rect, k => {
      const i = k * 4, a = ink[i + 3] / 255;
      for (let j = 0; j < 3; j++) {
        rgb[k * 3 + j] = Math.round(rgb[k * 3 + j] * (1 - a) + ink[i + j] * a);
        exportRgb[k * 3 + j] = Math.round(exportRgb[k * 3 + j] * (1 - a) + ink[i + j] * a);
      }
      palette[i + 3] = Math.round(palette[i + 3] * (1 - a));
    });
  return { size, rgb, exportRgb, palette };
}
