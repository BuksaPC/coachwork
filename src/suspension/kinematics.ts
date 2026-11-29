/**
 * Planar (front-view) suspension kinematics. Coordinates are (y, z) in metres for the LEFT wheel: y is outboard from
 * the car centreline, z is up from the ground. The knuckle is a rigid body whose pose (wheel-centre position and
 * rotation) is solved from the linkage constraints by Newton iteration, so every curve is a real linkage solve:
 *   - double wishbone / multi-link / pushrod: four-bar (two arms, each a circle constraint),
 *   - MacPherson: one lower arm (circle) and a strut whose axis passes through the fixed top mount (slider),
 *   - torsion beam / solid axle: rigid, no camber change relative to the body in heave.
 * Camber is "top outward positive" (degrees) like the UI parameter would be if it were not negative-in: a typical
 * static camber of -1 deg is the top leaning in. Toe is toe-in positive (degrees).
 */
import type { SuspensionType } from '../beamng/params';

export type V2 = [number, number];
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
export const isRigidAxle = (t: SuspensionType) => t === 'solid_axle_coil' || t === 'solid_axle_leaf';
export const isRigid = (t: SuspensionType) => isRigidAxle(t) || t === 'torsion_beam';
export const isLinkage = (t: SuspensionType) => t === 'double_wishbone' || t === 'multilink' || t === 'pushrod';

/** Dimensions the chassis builder derives from the layout and tyre; the kinematic hardpoints scale from them. */
export interface AxleDims {
  halfTrack: number; // T
  kx: number; // ball-joint y
  zc: number; // wheel-centre height
  zlow: number;
  zup: number;
  tyreRadius: number;
  /** Longitudinal distance of the steering/toe-link arm from the wheel centre. */
  armX: number;
}

export function axleDims(layoutTrack: number, hubZ: number, tire: { width: number; radius: number; rimRadius: number }): AxleDims {
  const T = layoutTrack / 2;
  const rimR = Math.max(0.12, Math.min(tire.rimRadius, tire.radius - 0.04));
  const hw = Math.min(0.2, Math.max(0.07, tire.width / 2));
  return { halfTrack: T, kx: Math.max(0.15, T - hw - 0.03), zc: hubZ, zlow: hubZ - 0.62 * rimR, zup: hubZ + 0.75 * rimR, tyreRadius: tire.radius, armX: 0.13 };
}

/** User geometry options; undefined = the built (legacy) geometry for that item. Angles in degrees, inboard end up positive. */
export interface GeoOptions {
  lowerAngle?: number;
  upperAngle?: number;
  upperRatio?: number;
  strutAngle?: number;
  /** Static roll-centre height target (m). */
  rollCentre?: number;
  tieOffset?: number;
}

export interface Hardpoints {
  type: SuspensionType;
  LI: V2; // lower arm inboard
  LO: V2; // lower ball joint
  UI: V2; // upper arm inboard (linkage) - unused for strut/rigid
  UO: V2; // upper ball joint / strut guide
  WC: V2;
  TO: V2; // tie-rod outer (on knuckle)
  Top: V2; // spring top mount (body)
  /** Strut top mount (body); only for MacPherson. */
  strutTop?: V2;
  /** Spring lower end on the knuckle is LO. */
  lowerArmLength: number;
  upperArmLength: number;
  /** Panhard / lateral link height for rigid axles. */
  lateralHeight?: number;
}

const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const add = (a: V2, b: V2): V2 => [a[0] + b[0], a[1] + b[1]];
const len = (a: V2) => Math.hypot(a[0], a[1]);
const cross = (a: V2, b: V2) => a[0] * b[1] - a[1] * b[0];
const rot = (p: V2, a: number): V2 => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];

/** Legacy table roll-centre heights (m) of the rigid types, used when no target is set. */
export const RIGID_RC: Record<string, number> = { torsion_beam: 0.25, solid_axle_coil: 0.35, solid_axle_leaf: 0.4 };

/** Hardpoints for a type. Anything left undefined reproduces the geometry chassis.ts has always built. */
export function hardpoints(type: SuspensionType, d: AxleDims, geo: GeoOptions = {}, strutReach = 0.32): Hardpoints {
  const { kx, zc, zlow, zup, halfTrack: T } = d;
  const LO: V2 = [kx, zlow];
  const WC: V2 = [T, zc];
  const TO: V2 = [kx - 0.01, zc - 0.03];
  const xiL = Math.max(0.16, kx - 0.4);
  let LI: V2 = [xiL, zlow + 0.02];
  let lowerLen = len(sub(LO, LI));
  if (geo.lowerAngle !== undefined) {
    const a = geo.lowerAngle * D2R;
    LI = [kx - lowerLen * Math.cos(a), zlow + lowerLen * Math.sin(a)];
  }
  let UO: V2 = [kx - 0.02, zup];
  const xiU = Math.max(0.18, kx - 0.32);
  let UI: V2 = [xiU, zup];
  let upperLen = len(sub(UO, UI));
  const legacyUpperAngle = Math.atan2(UI[1] - UO[1], UO[0] - UI[0]);
  const hp: Hardpoints = { type, LI, LO, UI, UO, WC, TO, Top: [kx - 0.17, zc + 0.38], lowerArmLength: lowerLen, upperArmLength: upperLen };
  if (type === 'macpherson') {
    if (geo.strutAngle !== undefined) UO = [kx - (zup - zlow) * Math.tan(geo.strutAngle * D2R), zup];
    const axis = sub(UO, LO);
    const n = Math.hypot(axis[0], axis[1]);
    hp.UO = UO;
    hp.strutTop = [UO[0] + (axis[0] / n) * strutReach, UO[1] + (axis[1] / n) * strutReach];
    hp.Top = hp.strutTop;
    hp.LI = LI;
    hp.upperArmLength = 0;
  } else if (isLinkage(type)) {
    if (geo.upperRatio !== undefined) upperLen = lowerLen * geo.upperRatio;
    const place = (angleRad: number): V2 => [UO[0] - upperLen * Math.cos(angleRad), UO[1] + upperLen * Math.sin(angleRad)];
    if (geo.upperRatio !== undefined || geo.upperAngle !== undefined) {
      const ang = geo.upperAngle !== undefined ? geo.upperAngle * D2R : legacyUpperAngle;
      UI = place(ang);
    }
    hp.UI = UI;
    hp.upperArmLength = upperLen;
    if (geo.rollCentre !== undefined) {
      // solve the upper-arm angle that puts the static roll centre at the target: scan for a bracket, then bisect
      const rcAt = (ang: number) => rollCentreAt({ ...hp, UI: place(ang) }, d, 0);
      const target = geo.rollCentre;
      const grid: { a: number; e: number }[] = [];
      for (let g = -25; g <= 40; g += 0.5) {
        const e = rcAt(g * D2R) - target;
        if (Number.isFinite(e)) grid.push({ a: g * D2R, e });
      }
      let best: number | null = null;
      let bestDist = Infinity;
      for (let i = 1; i < grid.length; i++) {
        if (grid[i - 1].e * grid[i].e <= 0) {
          let lo = grid[i - 1].a,
            hi = grid[i].a;
          const elo = grid[i - 1].e;
          for (let k = 0; k < 40; k++) {
            const mid = (lo + hi) / 2;
            const em = rcAt(mid) - target;
            if (em * elo > 0) lo = mid;
            else hi = mid;
          }
          const a = (lo + hi) / 2;
          const dist = Math.abs(a - legacyUpperAngle);
          if (dist < bestDist) {
            bestDist = dist;
            best = a;
          }
        }
      }
      if (best === null && grid.length) best = grid.reduce((m, g) => (Math.abs(g.e) < Math.abs(m.e) ? g : m)).a;
      if (best !== null) hp.UI = place(best);
    }
    hp.LI = LI;
  } else {
    hp.lateralHeight = geo.rollCentre ?? RIGID_RC[type];
    hp.Top = type === 'torsion_beam' ? [kx - 0.12, zc + 0.32] : [kx - 0.08, zc + 0.36];
  }
  return hp;
}

/** The upper-arm angle (deg, inboard up) of a hardpoint set. */
export const upperAngleOf = (h: Hardpoints) => Math.atan2(h.UI[1] - h.UO[1], h.UO[0] - h.UI[0]) * R2D;
export const lowerAngleOf = (h: Hardpoints) => Math.atan2(h.LI[1] - h.LO[1], h.LO[0] - h.LI[0]) * R2D;
export const strutAngleOf = (h: Hardpoints) => Math.atan2(h.LO[0] - h.UO[0], h.UO[1] - h.LO[1]) * R2D;

/** Knuckle pose: wheel-centre position and rotation (rad, counter-clockwise in the (y,z) plane). */
export interface Pose {
  y: number;
  z: number;
  a: number;
}

interface Circle {
  kind: 'circle';
  k: V2; // point on the knuckle relative to the wheel centre
  B: V2; // fixed body point
  L: number;
}
interface Slider {
  kind: 'line';
  k: V2;
  e: V2; // direction of the line in the knuckle frame
  B: V2;
}
type Constraint = Circle | Slider;

function constraintsOf(h: Hardpoints): Constraint[] {
  if (isRigid(h.type)) return [];
  const rel = (p: V2) => sub(p, h.WC);
  const out: Constraint[] = [{ kind: 'circle', k: rel(h.LO), B: h.LI, L: len(sub(h.LO, h.LI)) }];
  if (h.type === 'macpherson') {
    const axis = sub(h.UO, h.LO);
    out.push({ kind: 'line', k: rel(h.LO), e: axis, B: h.strutTop! });
  } else out.push({ kind: 'circle', k: rel(h.UO), B: h.UI, L: len(sub(h.UO, h.UI)) });
  return out;
}

const world = (pose: Pose, k: V2): V2 => add([pose.y, pose.z], rot(k, pose.a));

function residual(cs: Constraint[], pose: Pose, zTarget: number): number[] {
  const r = cs.map((c) => {
    const w = world(pose, c.k);
    if (c.kind === 'circle') return len(sub(w, c.B)) - c.L;
    const e = rot(c.e, pose.a);
    return cross(sub(c.B, w), e) / len(e);
  });
  r.push(pose.z - zTarget);
  return r;
}

function solve3(J: number[][], b: number[]): number[] | null {
  const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const d = det(J);
  if (Math.abs(d) < 1e-14) return null;
  const col = (c: number) => J.map((row, i) => row.map((v, j) => (j === c ? b[i] : v)));
  return [det(col(0)) / d, det(col(1)) / d, det(col(2)) / d];
}

/** Solves the knuckle pose for wheel-centre height zc + travel (travel up = bump). Returns null if the linkage cannot reach it. */
export function solvePose(h: Hardpoints, travel: number, guess?: Pose): Pose | null {
  const zT = h.WC[1] + travel;
  if (isRigid(h.type)) return { y: h.WC[0], z: zT, a: 0 };
  const cs = constraintsOf(h);
  let p: Pose = guess ? { ...guess, z: zT } : { y: h.WC[0], z: zT, a: 0 };
  for (let it = 0; it < 40; it++) {
    const r = residual(cs, p, zT);
    if (Math.max(...r.map(Math.abs)) < 1e-12) return p;
    const e = 1e-7;
    const cols = [
      residual(cs, { ...p, y: p.y + e }, zT),
      residual(cs, { ...p, z: p.z + e }, zT),
      residual(cs, { ...p, a: p.a + e }, zT)
    ];
    const J = [0, 1, 2].map((i) => [0, 1, 2].map((j) => (cols[j][i] - r[i]) / e));
    const dx = solve3(J, r);
    if (!dx) return null;
    let step = 1;
    // damp large steps so a poor guess cannot jump to the other circle intersection
    const mag = Math.hypot(dx[0], dx[1], dx[2] * 0.3);
    if (mag > 0.05) step = 0.05 / mag;
    p = { y: p.y - dx[0] * step, z: p.z - dx[1] * step, a: p.a - dx[2] * step };
  }
  const r = residual(cs, p, zT);
  return Math.max(...r.map(Math.abs)) < 1e-8 ? p : null;
}

/** Intersection of two lines (point + direction); null when parallel. */
function intersect(p1: V2, d1: V2, p2: V2, d2: V2): V2 | null {
  const c = cross(d1, d2);
  if (Math.abs(c) < 1e-9 * len(d1) * len(d2)) return null;
  const t = cross(sub(p2, p1), d2) / c;
  return [p1[0] + d1[0] * t, p1[1] + d1[1] * t];
}

/** Instantaneous centre of the knuckle in the front view (null = at infinity, with the common direction). */
export function instantCentre(h: Hardpoints, pose: Pose): { ic: V2 | null; dir: V2 } {
  const cs = constraintsOf(h);
  if (cs.length < 2) return { ic: null, dir: [1, 0] };
  const lines = cs.map((c) => {
    const w = world(pose, c.k);
    if (c.kind === 'circle') return { p: c.B, d: sub(w, c.B) };
    const e = rot(c.e, pose.a);
    return { p: c.B, d: [-e[1], e[0]] as V2 }; // force line is perpendicular to the strut axis through the top mount
  });
  const ic = intersect(lines[0].p, lines[0].d, lines[1].p, lines[1].d);
  return { ic, dir: lines[0].d };
}

/** Contact patch of a pose. */
export const contactPatch = (h: Hardpoints, d: AxleDims, pose: Pose): V2 => world(pose, [0, -d.tyreRadius]);

/** Roll-centre height (m above the ground reference) by the instant-centre construction for a single wheel at `travel`. */
export function rollCentreAt(h: Hardpoints, d: AxleDims, travel: number, guess?: Pose): number {
  if (isRigid(h.type)) return h.lateralHeight ?? 0.3;
  const pose = solvePose(h, travel, guess);
  if (!pose) return NaN;
  const { ic, dir } = instantCentre(h, pose);
  const cp = contactPatch(h, d, pose);
  const dv: V2 = ic ? sub(ic, cp) : dir;
  if (Math.abs(dv[0]) < 1e-9) return NaN;
  const rc = cp[1] + (dv[1] / dv[0]) * (0 - cp[0]);
  // the contact patch height at the static pose is the ground; report height above that
  const ground = h.WC[1] - d.tyreRadius;
  return Math.max(-0.5, Math.min(1.5, rc - ground));
}

export interface TravelSample {
  /** Wheel travel in m (bump positive). */
  z: number;
  /** Camber (deg, top outward positive) relative to the body, including the static setting. */
  camber: number;
  /** Toe-in (deg) including the static setting. */
  toe: number;
  /** Lateral movement of the contact patch (m, outward positive) relative to the static position. */
  track: number;
  /** Single-wheel roll-centre height (m). */
  rc: number;
  /** Spring motion ratio (spring length change per wheel travel) and installation ratio (its square). */
  mr: number;
}

export interface KinematicInput {
  type: SuspensionType;
  dims: AxleDims;
  geo: GeoOptions;
  /** Static camber (deg, negative = top in, as in the chassis parameter) and static toe-in (deg). */
  staticCamber: number;
  staticToe: number;
  travelBump: number;
  travelDroop: number;
  /** Ride-height offset (m, raises the body): the design position moves this far down in travel. */
  rideHeight?: number;
  /** Fixed motion ratio for the pushrod bell crank (the spring is not on the lower joint). */
  pushrodRatio?: number;
  strutReach?: number;
}

/**
 * The tie-rod toe model. The rod's front-view geometry is a circle about its inner pivot; the toe change is the
 * difference between where the rod forces the steering-arm point to be and where the rigid knuckle carries it,
 * divided by the arm length. The inner pivot height is placed where it minimises bump steer over the travel
 * (what a designer would do), then moved by `tieOffset` so the effect of getting it wrong can be seen.
 */
function toeModel(h: Hardpoints, d: AxleDims, tieOffset: number, p0: Pose, poses: Pose[]) {
  if (isRigid(h.type)) return () => 0;
  const toRel = sub(h.TO, h.WC);
  const to0 = world(p0, toRel);
  const make = (yIn: number, zIn: number) => {
    const TI: V2 = [yIn, zIn];
    const Lt = len(sub(to0, TI));
    return (pose: Pose) => {
      const w = world(pose, toRel);
      const dz = w[1] - TI[1];
      if (Math.abs(dz) >= Lt) return 0;
      const yForced = TI[0] + Math.sign(to0[0] - TI[0]) * Math.sqrt(Lt * Lt - dz * dz);
      return (yForced - w[0]) / d.armX;
    };
  };
  let bestZ = to0[1],
    bestY = 0.45 * d.halfTrack,
    bestCost = Infinity;
  for (let j = 0; j <= 16; j++) {
    const yIn = 0.2 * d.halfTrack + (j * (Math.min(0.8 * d.halfTrack, h.TO[0] - 0.1) - 0.2 * d.halfTrack)) / 16;
    for (let k = -40; k <= 40; k++) {
      const zIn = to0[1] + k * 0.003;
      const f = make(yIn, zIn);
      const f0 = f(p0);
      let cost = 0;
      for (const p of poses) cost += (f(p) - f0) ** 2;
      if (cost < bestCost) {
        bestCost = cost;
        bestZ = zIn;
        bestY = yIn;
      }
    }
  }
  return make(bestY, bestZ + tieOffset);
}

/** Sweeps wheel travel from full droop to full bump (n+1 samples). */
export function sweepTravel(inp: KinematicInput, n = 24, extraBump = 0): { hp: Hardpoints; samples: TravelSample[]; staticIndex: number } {
  const h = hardpoints(inp.type, inp.dims, inp.geo, inp.strutReach ?? 0.32);
  const lo = -inp.travelDroop,
    hi = inp.travelBump + extraBump;
  const rh = inp.rideHeight ?? 0;
  const p0 = solvePose(h, -rh)!;
  const cp0 = contactPatch(h, inp.dims, p0);
  const samples: TravelSample[] = [];
  const nHalf = Math.max(2, Math.round((n * inp.travelDroop) / (inp.travelDroop + inp.travelBump + extraBump)));
  const nUp = Math.max(2, n - nHalf);
  const zs: number[] = [
    ...Array.from({ length: nHalf }, (_, i) => lo + ((0 - lo) * i) / nHalf),
    ...Array.from({ length: nUp + 1 }, (_, i) => (hi * i) / nUp)
  ];
  // march outward from the static pose so each solve starts from its neighbour
  const poses = new Map<number, Pose>();
  const order = [...zs.keys()].sort((a, b) => Math.abs(zs[a]) - Math.abs(zs[b]));
  for (const i of order) {
    const z = zs[i];
    let guess: Pose = p0;
    let best = Infinity;
    for (const [k, pk] of poses) {
      const dd = Math.abs(zs[k] - z);
      if (dd < best) {
        best = dd;
        guess = pk;
      }
    }
    const pose = solvePose(h, z - rh, guess);
    if (!pose) continue;
    poses.set(i, pose);
  }
  const toe = toeModel(h, inp.dims, inp.geo.tieOffset ?? 0, p0, [...poses.values()].filter((_, k) => k % 2 === 0));
  const toeAt0 = toe(p0);
  for (let i = 0; i < zs.length; i++) {
    const pose = poses.get(i);
    if (!pose) continue;
    const cp = contactPatch(h, inp.dims, pose);
    const camberOut = -(pose.a - p0.a) * R2D; // CCW rotation moves the top inboard for the left wheel
    samples.push({
      z: zs[i],
      camber: inp.staticCamber + camberOut,
      toe: inp.staticToe + (toe(pose) - toeAt0) * R2D,
      track: cp[0] - cp0[0],
      rc: rollCentreAt(h, inp.dims, zs[i] - rh, pose),
      mr: 1
    });
  }
  // motion ratio from the spring length against travel
  const springLen = (z: number): number | null => {
    const pose = poses.get(zs.indexOf(z));
    if (!pose) return null;
    if (inp.type === 'pushrod') return null;
    return len(sub(world(pose, sub(h.LO, h.WC)), h.Top));
  };
  for (let i = 0; i < samples.length; i++) {
    const a = samples[Math.max(0, i - 1)],
      b = samples[Math.min(samples.length - 1, i + 1)];
    const la = springLen(a.z),
      lb = springLen(b.z);
    if (inp.type === 'pushrod') samples[i].mr = inp.pushrodRatio ?? 0.9;
    else if (la !== null && lb !== null && b.z !== a.z) samples[i].mr = Math.max(0.2, Math.abs((lb - la) / (b.z - a.z)));
  }
  // sample at the design position: nearest to travel 0
  let staticIndex = 0;
  for (let i = 0; i < samples.length; i++) if (Math.abs(samples[i].z) < Math.abs(samples[staticIndex].z)) staticIndex = i;
  return { hp: h, samples, staticIndex };
}

/** Interpolates a sample field at travel z. */
export function at(samples: TravelSample[], z: number, key: 'camber' | 'toe' | 'track' | 'rc' | 'mr'): number {
  if (!samples.length) return 0;
  if (z <= samples[0].z) return samples[0][key];
  for (let i = 1; i < samples.length; i++) {
    if (z <= samples[i].z) {
      const a = samples[i - 1],
        b = samples[i];
      return a[key] + ((b[key] - a[key]) * (z - a.z)) / (b.z - a.z || 1);
    }
  }
  return samples[samples.length - 1][key];
}

export interface RollKinematics {
  /** Outer-wheel camber change relative to the ground per degree of body roll (1 = wheel leans with the body, 0 = stays upright). */
  outerRate: number;
  /** Camber relative to the body per degree of roll (deg/deg), e.g. -0.6 for a typical SLA. */
  bodyRate: number;
  /** Roll-centre height and lateral shift for roll angles 0..maxRoll (deg). */
  rcMigration: { roll: number; height: number; shift: number }[];
  /** Camber (deg, relative to the ground, top outward positive) of the outside and inside wheel vs body roll. */
  camberInRoll: { roll: number; outer: number; inner: number }[];
}

/** Body roll about the static roll centre: the outer wheel goes into bump by (t/2) sin(roll), the inner wheel into droop. */
export function rollBehaviour(inp: KinematicInput, maxRollDeg = 4, steps = 8): RollKinematics {
  const h = hardpoints(inp.type, inp.dims, inp.geo, inp.strutReach ?? 0.32);
  const T = inp.dims.halfTrack;
  // operate around the design ride height, as sweepTravel does
  const base = -(inp.rideHeight ?? 0);
  const rc0 = rollCentreAt(h, inp.dims, base);
  const camberAt = (travel: number): number => {
    if (isRigid(h.type)) return 0;
    const pose = solvePose(h, travel);
    return pose ? -pose.a * R2D : 0;
  };
  const camber0 = camberAt(base);
  const migr: RollKinematics['rcMigration'] = [];
  const cam: RollKinematics['camberInRoll'] = [];
  const rigidAxle = isRigidAxle(inp.type);
  for (let i = 0; i <= steps; i++) {
    const roll = (maxRollDeg * i) / steps;
    const phi = roll * D2R;
    // heave of each wheel relative to the body at the roll centre height
    const zo = T * Math.sin(phi),
      zi = -T * Math.sin(phi);
    let height = rc0;
    let shift = 0;
    if (isRigid(inp.type)) {
      // rigid axles: the lateral link defines the roll centre, which rises/falls with the body at the link's end
      height = rc0;
    } else {
      const lineAt = (travel: number, sign: number) => {
        const pose = solvePose(h, travel);
        if (!pose) return null;
        const { ic, dir } = instantCentre(h, pose);
        const cp = contactPatch(h, inp.dims, pose);
        const d: V2 = ic ? sub(ic, cp) : dir;
        // mirror the right wheel into the common frame (y positive left)
        return { p: [sign * cp[0], cp[1]] as V2, d: [sign * d[0], d[1]] as V2 };
      };
      const lo = lineAt(base + zo, 1),
        li = lineAt(base + zi, -1);
      if (lo && li) {
        const X = intersect(lo.p, lo.d, li.p, li.d);
        if (X) {
          const ground = (lo.p[1] + li.p[1]) / 2;
          height = Math.max(-0.5, Math.min(1.5, X[1] - ground));
          shift = X[0];
        }
      }
      // intersection geometry at 0 roll degenerates (both lines coincide): use the single-wheel value
      if (i === 0) {
        height = rc0;
        shift = 0;
      }
    }
    migr.push({ roll, height, shift });
    const co = rigidAxle ? 0 : camberAt(base + zo) - camber0;
    const ci = rigidAxle ? 0 : camberAt(base + zi) - camber0;
    // relative to the ground: the body leans outward by roll, so the outer wheel's top goes outward (+)
    const sc = inp.staticCamber;
    if (rigidAxle) cam.push({ roll, outer: sc, inner: sc });
    else cam.push({ roll, outer: sc + co + roll, inner: sc + ci - roll });
  }
  const last = cam[cam.length - 1];
  const sc = inp.staticCamber;
  return { outerRate: maxRollDeg ? (last.outer - sc) / maxRollDeg : 0, bodyRate: rigidAxle ? -1 : maxRollDeg ? (last.outer - sc - maxRollDeg) / maxRollDeg : 0, rcMigration: migr, camberInRoll: cam };
}

/** Roll-centre height of an axle as the handling model should use it: kinematic value at the design position. */
export function staticRollCentre(inp: KinematicInput): number {
  const h = hardpoints(inp.type, inp.dims, inp.geo, inp.strutReach ?? 0.32);
  const v = rollCentreAt(h, inp.dims, -(inp.rideHeight ?? 0));
  return Number.isFinite(v) ? Math.max(-0.5, Math.min(1.5, v)) : RIGID_RC[inp.type] ?? 0.1;
}
