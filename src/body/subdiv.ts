/**
 * Catmull-Clark subdivision of a regular quad grid (open along u, periodic along v) with semi-sharp creases.
 *
 * On a regular grid every interior vertex has valence 4, and Catmull-Clark reduces exactly to a tensor product of
 * the 1D cubic B-spline rules (edge point = midpoint, vertex point = (1,6,1)/8). Open ends use the boundary rule
 * (end points stay, boundary curves stay B-splines). Creases are per vertex and per direction:
 *   sharpV[i,j] creases the line running along u through (i,j) — the v-pass keeps that vertex (crease vertex rule),
 *   sharpU[i,j] creases the line running along v through (i,j) — the u-pass keeps it.
 * Sharpness 4 is a permanent hard crease, including at export L4.
 * Fractional sharpness blends smooth and sharp rules and decrements by one per level, as in semi-sharp CC creases.
 */
export interface Grid {
  U: number; // lines along u (stations), open
  V: number; // points around (periodic)
  pos: Float64Array; // (i * V + j) * 3
}

export interface CreasedGrid extends Grid {
  sharpU: Float32Array;
  sharpV: Float32Array;
}

function passV(g: CreasedGrid): CreasedGrid {
  const { U, V, pos, sharpU, sharpV } = g;
  const V2 = V * 2;
  const out = new Float64Array(U * V2 * 3);
  const su = new Float32Array(U * V2);
  const sv = new Float32Array(U * V2);
  for (let i = 0; i < U; i++) {
    const base = i * V;
    const ob = i * V2;
    for (let j = 0; j < V; j++) {
      const jm = (j + V - 1) % V,
        jp = (j + 1) % V;
      const a = (base + jm) * 3,
        b = (base + j) * 3,
        c = (base + jp) * 3;
      const s = sharpV[base + j];
      const o = (ob + 2 * j) * 3;
      for (let k = 0; k < 3; k++) {
        const smooth = (pos[a + k] + 6 * pos[b + k] + pos[c + k]) / 8;
        out[o + k] = s >= 1 ? pos[b + k] : s > 0 ? smooth + (pos[b + k] - smooth) * s : smooth;
        out[o + 3 + k] = (pos[b + k] + pos[c + k]) / 2;
      }
      sv[ob + 2 * j] = s >= 4 ? s : Math.max(0, s - 1);
      sv[ob + 2 * j + 1] = 0;
      su[ob + 2 * j] = sharpU[base + j];
      su[ob + 2 * j + 1] = (sharpU[base + j] + sharpU[base + jp]) / 2;
    }
  }
  return { U, V: V2, pos: out, sharpU: su, sharpV: sv };
}

function passU(g: CreasedGrid): CreasedGrid {
  const { U, V, pos, sharpU, sharpV } = g;
  const U2 = U * 2 - 1;
  const out = new Float64Array(U2 * V * 3);
  const su = new Float32Array(U2 * V);
  const sv = new Float32Array(U2 * V);
  for (let i = 0; i < U; i++) {
    for (let j = 0; j < V; j++) {
      const b = (i * V + j) * 3;
      const o = (2 * i * V + j) * 3;
      const s = sharpU[i * V + j];
      if (i === 0 || i === U - 1) {
        for (let k = 0; k < 3; k++) out[o + k] = pos[b + k];
      } else {
        const a = ((i - 1) * V + j) * 3,
          c = ((i + 1) * V + j) * 3;
        for (let k = 0; k < 3; k++) {
          const smooth = (pos[a + k] + 6 * pos[b + k] + pos[c + k]) / 8;
          out[o + k] = s >= 1 ? pos[b + k] : s > 0 ? smooth + (pos[b + k] - smooth) * s : smooth;
        }
      }
      su[2 * i * V + j] = s >= 4 ? s : Math.max(0, s - 1);
      sv[2 * i * V + j] = sharpV[i * V + j];
      if (i < U - 1) {
        const c = ((i + 1) * V + j) * 3;
        const oe = ((2 * i + 1) * V + j) * 3;
        for (let k = 0; k < 3; k++) out[oe + k] = (pos[b + k] + pos[c + k]) / 2;
        su[(2 * i + 1) * V + j] = 0;
        sv[(2 * i + 1) * V + j] = (sharpV[i * V + j] + sharpV[(i + 1) * V + j]) / 2;
      }
    }
  }
  return { U: U2, V, pos: out, sharpU: su, sharpV: sv };
}

export function subdivide(g: CreasedGrid, levels: number): CreasedGrid {
  let cur = g;
  for (let l = 0; l < levels; l++) cur = passU(passV(cur));
  return cur;
}

/**
 * Applies the same (linear) subdivision to a displacement field on the cage. Because subdivision is linear in the
 * positions, the refined displacement equals refine(cage + d) - refine(cage).
 */
export function subdivideField(U: number, V: number, field: Float64Array, sharpU: Float32Array, sharpV: Float32Array, levels: number): Float64Array {
  return subdivide({ U, V, pos: field, sharpU, sharpV }, levels).pos;
}
