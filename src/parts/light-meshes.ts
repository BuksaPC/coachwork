/** Light material semantics shared by fixture placement, JBeam and export. */
import type { FixtureInstance } from '../core/design';
import { computeNormals, type MaterialId, type MeshData } from '../core/mesh';

export type LightSide = 'L' | 'R';
export const SIDED_LIGHTS = new Set<string>(['light_head', 'light_tail', 'light_indicator']);
export const LIGHT_MATERIALS: ReadonlySet<MaterialId> = new Set<MaterialId>([
  'light_head', 'light_tail', 'light_indicator', 'light_reverse', 'light_fog', 'light_brake',
  'light_head_L', 'light_head_R', 'light_tail_L', 'light_tail_R', 'light_indicator_L', 'light_indicator_R'
]);
export const baseLightMaterial = (id: MaterialId): MaterialId => id.replace(/_[LR]$/, '') as MaterialId;

/** Longest instance id wins, including ids containing underscores or another instance's prefix. */
export function instanceOfMesh(fixtures: FixtureInstance[], name: string): FixtureInstance | undefined {
  return [...fixtures].sort((a, b) => b.id.length - a.id.length).find((f) => name.startsWith(`fx_${f.id}_`));
}
export const isPlateFixtureMesh = (fixtures: FixtureInstance[], mesh: MeshData): boolean => instanceOfMesh(fixtures, mesh.name)?.type === 'license_plate';

/** Split even full-width lenses exactly at X=0; interpolate UVs at the cut. No saved design mutation. */
export function splitLightMesh(mesh: MeshData): MeshData[] {
  if (!SIDED_LIGHTS.has(mesh.material)) return [mesh];
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < mesh.positions.length; i += 3) { min = Math.min(min, mesh.positions[i]); max = Math.max(max, mesh.positions[i]); }
  if (min >= 0 || max <= 0) return [{ ...mesh, material: `${mesh.material}_${max > 0 ? 'L' : 'R'}` as MaterialId }];
  return (['L', 'R'] as const).flatMap((side) => {
    const sign = side === 'L' ? 1 : -1;
    const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const poly = Array.from(mesh.indices.subarray(t, t + 3), (i) => [
        ...mesh.positions.subarray(i * 3, i * 3 + 3), mesh.uvs?.[i * 2] ?? 0, mesh.uvs?.[i * 2 + 1] ?? 0
      ]);
      const clipped: number[][] = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const insideA = a[0] * sign >= 0, insideB = b[0] * sign >= 0;
        if (insideA) clipped.push(a);
        if (insideA !== insideB) {
          const f = -a[0] / (b[0] - a[0]);
          clipped.push(a.map((v, k) => k === 0 ? 0 : v + (b[k] - v) * f));
        }
      }
      for (let i = 1; i + 1 < clipped.length; i++) {
        const a = clipped[0], b = clipped[i], c = clipped[i + 1];
        const ab = b.map((v, k) => v - a[k]), ac = c.map((v, k) => v - a[k]);
        if (Math.hypot(ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]) < 1e-14) continue;
        for (const v of [clipped[0], clipped[i], clipped[i + 1]]) {
          indices.push(positions.length / 3);
          positions.push(...v.slice(0, 3));
          uvs.push(...v.slice(3));
        }
      }
    }
    if (!indices.length) return [];
    const out: MeshData = { ...mesh, name: `${mesh.name}_${side}`, material: `${mesh.material}_${side}` as MaterialId,
      positions: new Float32Array(positions), uvs: new Float32Array(uvs), indices: new Uint32Array(indices), normals: undefined };
    out.normals = computeNormals(out);
    return [out];
  });
}
