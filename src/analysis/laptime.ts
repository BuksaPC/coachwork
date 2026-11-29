/**
 * Quasi-steady-state point-mass lap simulation on a centreline curvature profile.
 * Cornering speed from the handling model's lateral limit (with downforce), a friction ellipse for combined
 * grip, forward pass limited by the drivetrain force envelope (powerAt, best gear) and the tyre traction limit
 * (allocateTraction), backward pass limited by the braking model. A flying lap: no standing start, no gear-shift
 * time, no driver error, no weather.
 */
import { allocateTraction, plainDriveline, powerAt } from './drivetrain';
import { brakeState, G, maxLateral, resistance } from './model';
import type { VehicleInput } from './types';

/** A track as a list of segments: arc length (m) and corner radius (m, 0 = straight, negative = right-hander). */
export interface TrackDef {
  id: string;
  name: string;
  blurb: string;
  segments: [length: number, radius: number][];
}

export const TRACKS: TrackDef[] = [
  {
    id: 'handling',
    name: 'Handling circuit',
    blurb: 'Short club circuit: medium corners, one hairpin, a short straight.',
    segments: [[320, 0], [90, 70], [60, 0], [110, -55], [70, 140], [130, 0], [120, 35], [80, 0], [140, -90], [60, 0], [80, 45], [70, 0], [200, 400], [260, 0], [100, 30], [40, 0], [120, 80], [60, -60], [90, 120], [90, 0]]
  },
  {
    id: 'fast',
    name: 'Fast circuit',
    blurb: 'Long, fast test track: two long straights, big sweepers, a chicane and a slow hairpin.',
    segments: [[900, 0], [260, 300], [200, 0], [350, -500], [250, 0], [420, 700], [180, 0], [150, 90], [90, -90], [150, 0], [600, 0], [420, 450], [150, 0], [140, 40], [350, 0], [300, -320], [200, 0], [300, 250], [250, 0], [170, 120]]
  },
  {
    id: 'autocross',
    name: 'Autocross',
    blurb: 'Tight cone course: hairpins, slaloms and short squirts. Low speed, all about grip and agility.',
    segments: [[50, 0], [40, 14], [20, 0], [30, -20], [30, 20], [30, -20], [30, 20], [30, 0], [50, 12], [30, 0], [35, -15], [30, 0], [60, 25], [40, 0], [25, 15], [30, -18], [40, 0], [50, 20], [30, 0], [40, 12]]
  }
];

/** Lap length (m) summed from the segments. */
export const trackLength = (def: TrackDef): number => def.segments.reduce((a, [l]) => a + l, 0);

/** Description with the length derived from the track itself, so text and simulation cannot disagree. */
export const trackDescription = (def: TrackDef): string => {
  const km = trackLength(def) / 1000;
  return `${km.toFixed(1)} km. ${def.blurb}`;
};

export interface TrackPoint {
  s: number; // m along the lap
  x: number;
  y: number;
  curv: number; // 1/m, signed
  corner: number; // corner index (1-based) or 0 on straights
}

/** Samples the centreline every `ds` m. Heading is scaled so the lap turns exactly 360 deg; the position drift is spread along the lap. */
export function buildTrack(def: TrackDef, ds = 5): { points: TrackPoint[]; length: number } {
  const total = def.segments.reduce((a, [l]) => a + l, 0);
  const turn = def.segments.reduce((a, [l, r]) => a + (r ? l / r : 0), 0);
  const k = turn !== 0 ? (2 * Math.PI) / turn : 1; // net turn closes the loop (mostly left-handers)
  const pts: TrackPoint[] = [];
  let x = 0,
    y = 0,
    h = 0,
    s = 0,
    corner = 0;
  for (const [len, r] of def.segments) {
    const n = Math.max(1, Math.round(len / ds));
    const step = len / n;
    const c = r ? (1 / r) * k : 0;
    if (r) corner++;
    for (let i = 0; i < n; i++) {
      pts.push({ s, x, y, curv: c, corner: r ? corner : 0 });
      h += c * step;
      x += Math.cos(h) * step;
      y += Math.sin(h) * step;
      s += step;
    }
  }
  // close the loop: shear the drift out of the path
  for (const p of pts) {
    p.x -= (x * p.s) / total;
    p.y -= (y * p.s) / total;
  }
  return { points: pts, length: total };
}

export type LapMode = 'throttle' | 'brake' | 'corner';
export interface LapSample {
  s: number;
  x: number;
  y: number;
  v: number; // m/s
  mode: LapMode;
}
export interface LapResult {
  track: TrackDef;
  lapTime: number; // s
  length: number; // m
  samples: LapSample[];
  maxSpeed: number; // m/s
  avgSpeed: number;
  /** Slowest speed (m/s) in each corner, in lap order. */
  cornerMin: { corner: number; speed: number; radius: number }[];
  /** Share of the distance spent limited by the engine/traction (throttle), by the brakes, or by cornering grip. */
  share: Record<LapMode, number>;
}

/** Highest steady speed (m/s) at which the car can hold curvature `curv` (table lookup of the lateral limit). */
function makeCornerLimit(v: VehicleInput, vTop: number) {
  const step = 4;
  const n = Math.ceil(vTop / step) + 2;
  const ay: number[] = [];
  for (let i = 0; i <= n; i++) ay.push(maxLateral(v, Math.max(1, i * step)).ayG * G);
  const at = (sp: number) => {
    const f = Math.min(n - 1e-9, Math.max(0, sp / step));
    const i = Math.floor(f);
    return ay[i] + (ay[i + 1] - ay[i]) * (f - i);
  };
  return {
    ay: at,
    speed(curv: number): number {
      const c = Math.abs(curv);
      if (c < 1e-6) return vTop;
      let sp = Math.sqrt(at(20) / c);
      for (let i = 0; i < 12; i++) sp = Math.min(vTop, Math.sqrt(at(sp) / c));
      return Math.min(vTop, sp);
    }
  };
}

export function simulateLap(v: VehicleInput, def: TrackDef, ds = 5): LapResult {
  const dl = v.driveline ?? plainDriveline(v);
  const { points, length } = buildTrack(def, ds);
  const n = points.length;
  const gears = v.gearRatios.length;
  const mEff = v.massKg * 1.06;
  // force envelope of the engine over speed, best gear
  const vTop = 130;
  const engine = (sp: number) => {
    let best = 0;
    for (let g = 0; g < gears; g++) best = Math.max(best, powerAt(v, dl, g, sp).force);
    return best;
  };
  const limit = makeCornerLimit(v, vTop);
  const vCorner = points.map((p) => limit.speed(p.curv));
  const ayMax = (sp: number) => Math.max(0.5, limit.ay(sp));
  const ellipse = (sp: number, curv: number) => {
    const u = Math.min(0.999, (sp * sp * Math.abs(curv)) / ayMax(sp));
    return Math.sqrt(1 - u * u);
  };
  const accel = (sp: number, curv: number): number => {
    const e = ellipse(sp, curv);
    const fe = engine(sp);
    let ax = 3;
    let f = fe;
    for (let i = 0; i < 3; i++) {
      const grip = allocateTraction(v, dl, 1e9, ax, sp).total * e;
      f = Math.min(fe, grip);
      ax = Math.max(0, (f - resistance(v, sp)) / mEff);
    }
    return (f - resistance(v, sp)) / mEff;
  };
  const decel = (sp: number, curv: number) => brakeState(v, sp).a * ellipse(sp, curv);

  // forward then backward, repeated round the closed lap until the speed at the start line settles
  let vs = vCorner.slice();
  const tag: LapMode[] = new Array(n).fill('corner');
  const ds_ = length / n;
  for (let lap = 0; lap < 3; lap++) {
    const f = vs.slice();
    for (let k = 0; k < 2 * n; k++) {
      const i = k % n,
        j = (i + 1) % n;
      const a = accel(f[i], points[i].curv);
      const next = Math.sqrt(Math.max(1, f[i] * f[i] + 2 * a * ds_));
      if (next < f[j]) f[j] = Math.min(f[j], next);
    }
    const b = f.slice();
    for (let k = 2 * n; k > 0; k--) {
      const i = k % n,
        j = (k - 1 + n) % n;
      const a = decel(b[i], points[j].curv);
      const prev = Math.sqrt(b[i] * b[i] + 2 * a * ds_);
      if (prev < b[j]) b[j] = prev;
    }
    vs = b;
    // classify
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (vs[i] >= vCorner[i] * 0.995 && vCorner[i] < vTop * 0.999) tag[i] = 'corner';
      else tag[i] = vs[j] < vs[i] - 1e-6 ? 'brake' : 'throttle';
    }
  }
  let t = 0;
  const share: Record<LapMode, number> = { throttle: 0, brake: 0, corner: 0 };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    t += ds_ / Math.max(1, (vs[i] + vs[j]) / 2);
    share[tag[i]] += 1 / n;
  }
  const cornerMin = new Map<number, { corner: number; speed: number; radius: number }>();
  for (let i = 0; i < n; i++) {
    const c = points[i].corner;
    if (!c) continue;
    const cur = cornerMin.get(c);
    if (!cur || vs[i] < cur.speed) cornerMin.set(c, { corner: c, speed: vs[i], radius: Math.abs(1 / points[i].curv) });
  }
  const samples: LapSample[] = points.map((p, i) => ({ s: p.s, x: p.x, y: p.y, v: vs[i], mode: tag[i] }));
  return { track: def, lapTime: t, length, samples, maxSpeed: Math.max(...vs), avgSpeed: length / t, cornerMin: [...cornerMin.values()], share };
}

export const lapTimeString = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
