/**
 * Even spacing of the fitted cage lines at the tail.
 *
 * A hatch / wagon / box tail packs its stations (roof end, deck start, tail top, corner) into a few centimetres. The fit moves
 * those stations independently in height, so the profile through them (here: the upper rows, belt to roof) kinks: the surface
 * turns the wrong way for a station or two and shows as a dimple under the rear glass. Each node is moved towards the point
 * on the line between its two neighbours at the same fraction of the arc length, which keeps the spacing and removes the
 * kink; the stations outside the window and the lower rows are not touched.
 */
import { KH, NS, RING, ROW, ringIndex, type Cage } from './cage';

/** No node moves further than this (m) from the drawn fit: the lines stay within a centimetre of where the fit put them. */
export const MAX_MOVE = 0.01;

/** [first station, last station, first row, last row, passes] */
export type EvenWindow = [number, number, number, number, number];
/** Rear deck / tail top and corner, rows belt line up to the roof centre (rear: stations 29..39). */
export const TAIL_WINDOW: EvenWindow = [29, 39, 8, 13, 10];
/** The window with another number of passes (more passes: a straighter, smoother tail at a larger move). */
export const tailWindow = (passes: number): EvenWindow => [29, 39, 8, 13, passes];

export function evenStations(cage: Cage, offsets: number[], strength: number, windows: EvenWindow[] = [TAIL_WINDOW], maxMove = MAX_MOVE): void {
  if (strength <= 0) return;
  const start = offsets.slice();
  const at = (s: number, k: number, c: number) => cage.pos[(s * RING + ringIndex(k, 1)) * 3 + c] + offsets[(s * KH + k) * 3 + c] * strength;
  for (const [s0, s1, k0, k1, passes] of windows) {
    for (let pass = 0; pass < passes; pass++) {
      const P = new Map<number, number[]>();
      for (let s = s0 - 1; s <= s1 + 1; s++) for (let k = k0; k <= k1; k++) P.set(s * KH + k, [at(s, k, 0), at(s, k, 1), at(s, k, 2)]);
      for (let s = s0; s <= s1; s++) for (let k = k0; k <= k1; k++) {
        const a = P.get((s - 1) * KH + k)!, m = P.get(s * KH + k)!, b = P.get((s + 1) * KH + k)!;
        const da = Math.hypot(m[0] - a[0], m[1] - a[1], m[2] - a[2]), db = Math.hypot(b[0] - m[0], b[1] - m[1], b[2] - m[2]);
        const t = da / (da + db || 1);
        for (let c = 0; c < 3; c++) {
          const i = (s * KH + k) * 3 + c, v = offsets[i] + (a[c] + t * (b[c] - a[c]) - m[c]) * 0.6 / strength;
          offsets[i] = Math.max(start[i] - maxMove / strength, Math.min(start[i] + maxMove / strength, v));
        }
      }
    }
  }
  for (let i = 0; i < offsets.length; i++) offsets[i] = Math.round(offsets[i] * 1e5) / 1e5;
}

/**
 * The tail cap (last station) is a pole: every ring of the surface fans out of its top vertex. The fit lifts the tailgate rows
 * but leaves the cap at the slider body's height (its offsets taper to zero), so the profile falls several centimetres in one
 * cell into the pole and then turns rearwards: a round dimple under the rear glass. The cap's upper rows (belt to roof) follow
 * the last station's offset by `follow` (0 = the old, untouched cap; 1 = the same offset as the last station).
 */
export function followTailCap(offsets: number[], follow: number): number[] {
  const out = offsets.slice();
  for (let k = ROW.belt; k < KH; k++) for (const c of [1, 2]) out[((NS - 1) * KH + k) * 3 + c] = Math.round(follow * offsets[((NS - 2) * KH + k) * 3 + c] * 1e5) / 1e5;
  return out;
}
/** Candidate `follow` values, tried from the gentlest. */
export const TAIL_CAP_FOLLOW = [0.4, 0.55, 0.7, 0.8, 0.9, 1];
