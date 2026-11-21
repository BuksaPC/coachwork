/** Conforming L3/L4 cells over an L4 surface. Transition cells retain every shared edge midpoint. */
import type { SurfaceGrid } from './grid';

export interface SurfaceCell { i: number; j: number; size: number; boundary: [number, number][]; transition: boolean }
export interface AdaptivePlan { cells: SurfaceCell[]; refined: number; candidates: number }

export function adaptiveCells(g: SurfaceGrid, fields: Float32Array[], maxRefined: number): AdaptivePlan {
  const { U, V, pos, nrm } = g;
  if ((U - 1) % 2 || V % 2) throw new Error('Adaptive export requires an even L4 grid');
  const A = (U - 1) / 2, B = V / 2;
  const candidates: { id: number; score: number }[] = [];
  for (let a = 0; a < A; a++) for (let b = 0; b < B; b++) {
    const i = a * 2, j = b * 2;
    let crease = 0, bend = 0, cut = 0;
    const centre = ((i + 1) * V + j + 1) * 3;
    for (let di = 0; di <= 2; di++) for (let dj = 0; dj <= 2; dj++) {
      const id = (i + di) * V + (j + dj) % V;
      crease = Math.max(crease, g.sharpU?.[id] ?? 0, g.sharpV?.[id] ?? 0);
      const dot = nrm[id * 3] * nrm[centre] + nrm[id * 3 + 1] * nrm[centre + 1] + nrm[id * 3 + 2] * nrm[centre + 2];
      bend = Math.max(bend, 1 - Math.max(-1, Math.min(1, dot)));
    }
    for (const f of fields) {
      let lo = Infinity, hi = -Infinity;
      for (let di = 0; di <= 2; di++) for (let dj = 0; dj <= 2; dj++) {
        const x = f[(i + di) * V + (j + dj) % V];
        lo = Math.min(lo, x); hi = Math.max(hi, x);
      }
      if (lo <= 0.025 && hi >= -0.025) cut = 8;
    }
    // Midpoint deviation catches sculpt dents/arch-lip curvature even if vertex normals agree.
    const corners = [i * V + j, (i + 2) * V + j, (i + 2) * V + (j + 2) % V, i * V + (j + 2) % V];
    let error = 0;
    for (let c = 0; c < 3; c++) error += (pos[centre + c] - corners.reduce((s, id) => s + pos[id * 3 + c], 0) / 4) ** 2;
    const score = cut + Math.min(4, crease) + bend * 20 + Math.sqrt(error) * 100;
    if (cut || crease > 0 || bend > 0.002 || error > 0.000001) candidates.push({ id: a * B + b, score });
  }
  candidates.sort((a, b) => b.score - a.score || a.id - b.id);
  const chosen = candidates.slice(0, Math.max(0, Math.floor(maxRefined)));
  const refined = new Uint8Array(A * B);
  for (const c of chosen) refined[c.id] = 1;
  const isFine = (a: number, b: number) => a >= 0 && a < A && !!refined[a * B + (b + B) % B];
  const cells: SurfaceCell[] = [];
  const quad = (i: number, j: number, size: number): [number, number][] => [[i,j],[i+size,j],[i+size,j+size],[i,j+size]];
  for (let a = 0; a < A; a++) for (let b = 0; b < B; b++) {
    const i = a * 2, j = b * 2;
    if (isFine(a,b)) {
      for (let di = 0; di < 2; di++) for (let dj = 0; dj < 2; dj++) cells.push({ i:i+di, j:j+dj, size:1, boundary:quad(i+di,j+dj,1), transition:false });
    } else {
      const boundary: [number,number][] = [[i,j]];
      if (isFine(a,b-1)) boundary.push([i+1,j]);
      boundary.push([i+2,j]);
      if (isFine(a+1,b)) boundary.push([i+2,j+1]);
      boundary.push([i+2,j+2]);
      if (isFine(a,b+1)) boundary.push([i+1,j+2]);
      boundary.push([i,j+2]);
      if (isFine(a-1,b)) boundary.push([i,j+1]);
      cells.push({ i,j,size:2,boundary,transition:boundary.length>4 });
    }
  }
  return { cells, refined: chosen.length, candidates: candidates.length };
}
