/** Editable feature lines. Distances are measured in the undeformed surface metric, never world bounds. */
import type { BodyLine } from '../core/design';
import type { SurfaceGrid } from './grid';
import { makeSurface } from './surface';
import type { CarLayout } from '../core/contracts';

const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
const wrapDelta = (v: number) => ((v + 1.5) % 1) - 0.5;
const finite = (n: unknown, fallback: number, a: number, b: number) => typeof n === 'number' && Number.isFinite(n) ? clamp(n, a, b) : fallback;
export function normalizeLines(input: unknown): BodyLine[] {
  if (!Array.isArray(input)) return [];
  const ids = new Set<string>();
  return input.slice(0, 100).flatMap((l) => {
    if (!l || typeof l.id !== 'string' || ids.has(l.id) || !Array.isArray(l.points)) return [];
    ids.add(l.id);
    const points: [number, number][] = l.points.slice(0, 128).filter((p: unknown) => Array.isArray(p) && p.length === 2 && p.every((x: unknown) => typeof x === 'number' && Number.isFinite(x))).map((p: number[]) => [clamp(p[0], 0, 1), clamp(p[1], 0, 1)]);
    return [{ id: l.id, name: String(l.name ?? 'Body line').slice(0, 100), points,
      type: ['ridge', 'groove', 'step', 'swage'].includes(l.type) ? l.type : 'ridge',
      depth: finite(l.depth, 0.008, -0.1, 0.1), width: finite(l.width, 0.12, 0.02, 0.8),
      sharpness: finite(l.sharpness, 0.5, 0, 1), falloff: finite(l.falloff, 1, 0.2, 4),
      mirror: l.mirror === true, visible: l.visible !== false }];
  });
}

export const LINE_PRESETS = [
  { name: 'Side character line', type: 'ridge', points: [[0.24, 0.23], [0.5, 0.23], [0.79, 0.24]] },
  { name: 'Hood centre crease', type: 'ridge', points: [[0.07, 0.5], [0.18, 0.5], [0.32, 0.5]] },
  { name: 'Hood bulge edges', type: 'step', points: [[0.08, 0.41], [0.2, 0.42], [0.32, 0.43]] },
  { name: 'Shoulder line', type: 'ridge', points: [[0.3, 0.28], [0.55, 0.28], [0.83, 0.29]] },
  { name: 'Fender line', type: 'groove', points: [[0.16, 0.22], [0.2, 0.28], [0.26, 0.29], [0.3, 0.23]] },
  { name: 'Door swage', type: 'swage', points: [[0.35, 0.21], [0.5, 0.21], [0.66, 0.22]] }
] satisfies { name: string; type: BodyLine['type']; points: [number, number][] }[];

export function createBodyLine(id: string, preset?: number): BodyLine {
  const p = preset === undefined ? undefined : LINE_PRESETS[preset];
  return { id, name: p?.name ?? 'Body line', type: p?.type ?? 'ridge', points: p?.points.map((p) => [...p]) ?? [], depth: 0.008, width: 0.12, sharpness: 0.5, falloff: 1, mirror: true, visible: true };
}

/** Compact profile with a zero derivative at the edge; signed depth reverses every profile. */
export function lineProfile(distance: number, width: number, type: BodyLine['type'], sharpness: number, falloff: number): number {
  const t = distance / Math.max(0.01, width / 2);
  if (Math.abs(t) >= 1) return 0;
  const envelope = Math.pow(1 - t * t, falloff + 1);
  if (type === 'swage') return Math.sin(t * Math.PI * 2) * envelope;
  if (type === 'step') return Math.tanh(t * (3 + sharpness * 12)) * envelope;
  const ridge = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(t), 1 + (1 - sharpness) * 3)), falloff + 1);
  return type === 'groove' ? -ridge : ridge;
}

/** O(vertices × local segments), UV bounds reject unrelated vertices before metric evaluation. */
export function applyBodyLines(grid: SurfaceGrid, input: BodyLine[] | undefined): boolean {
  const lines = normalizeLines(input).filter((l) => l.visible && l.points.length > 1 && l.depth !== 0);
  if (!lines.length) return false;
  const surface = makeSurface(grid, {} as CarLayout);
  const offsets = new Float64Array(grid.U * grid.V);
  for (const l of lines) {
    const raw: { a: [number, number]; b: [number, number]; reflected: boolean }[] = [];
    // Mirror union (not sum) avoids doubling a centreline crease.
    for (let k = 1; k < l.points.length; k++) {
      const a = l.points[k - 1], b = l.points[k];
      raw.push({ a, b, reflected: false });
      if (l.mirror) raw.push({ a: [a[0], 1 - a[1]], b: [b[0], 1 - b[1]], reflected: true });
    }
    const segments = raw.map(({ a, b, reflected }) => {
      const midU = (a[0] + b[0]) / 2, midV = a[1] + wrapDelta(b[1] - a[1]) / 2;
      const e = 0.001, lo = Math.max(0, midU - e), hi = Math.min(1, midU + e);
      const u0 = surface.pointAt(lo, midV).position, u1 = surface.pointAt(hi, midV).position;
      const v0 = surface.pointAt(midU, midV - e).position, v1 = surface.pointAt(midU, midV + e).position;
      const su = Math.max(0.1, Math.hypot(...u0.map((x, c) => (u1[c] - x) / Math.max(e, hi - lo))));
      const sv = Math.max(0.1, Math.hypot(...v0.map((x, c) => (v1[c] - x) / (2 * e))));
      return { a, b, su, sv, reflected };
    });
    for (let i = 0; i < grid.U; i++) for (let j = 0; j < grid.V; j++) {
      const u = grid.us[i], v = grid.vs[j], idx = i * grid.V + j;
      let best = Infinity, signed = 0;
      for (const { a, b, su, sv, reflected } of segments) {
        // Conservative UV guard; actual width remains in metres below.
        if (u < Math.min(a[0], b[0]) - 0.3 || u > Math.max(a[0], b[0]) + 0.3) continue;
        const dx = (b[0] - a[0]) * su, dy = wrapDelta(b[1] - a[1]) * sv;
        const x = (u - a[0]) * su, y = wrapDelta(v - a[1]) * sv;
        const t = clamp((x * dx + y * dy) / Math.max(1e-12, dx * dx + dy * dy), 0, 1);
        const d = Math.hypot(x - t * dx, y - t * dy);
        // Coincident mirrors (including a centreline step) select their own side, not twice the depth.
        if (d < best - 1e-12 || (Math.abs(d - best) < 1e-12 && reflected === (v > 0.5))) { best = d; signed = d * (dx * y - dy * x < 0 ? -1 : 1) * (reflected ? -1 : 1); }
      }
      if (!Number.isFinite(best)) continue;
      offsets[idx] += l.depth * lineProfile(signed, l.width, l.type, l.sharpness, l.falloff);
    }
  }
  for (let k = 0; k < offsets.length; k++) for (let c = 0; c < 3; c++) grid.pos[k * 3 + c] += grid.nrm[k * 3 + c] * offsets[k];
  return true;
}
