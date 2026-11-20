/**
 * A small node/beam soft-body simulator in the spirit of BeamNG: explicit (semi-implicit Euler) integration at
 * 2000 Hz, beams with spring/damper (NORMAL, BOUNDED with limit springs, SUPPORT, HYDRO), plastic deformation and
 * breaking (with break groups), torsionbars, gravity, penalty ground contact with friction.
 *
 * pressureWheels are not generated node-by-node; each wheel is a rigid tyre disc on its axle nodes: the generated
 * tyre + hub mass is lumped onto the axle nodes, the tyre is a radial spring/damper against the ground at the
 * disc's lowest point, and a spin state with slip-based friction gives traction, rolling and braking.
 */
import type { Vec3 } from '../core/mesh';
import { DT as DT0, v3 } from './ctx';
import { FLT_MAX, generatedWheelMass, loadVehicle, type LoadedVehicle } from './jbeam';
import { defaultConfig, fuelKgOf } from './lint';
import type { BeamNGVehicle } from '../core/contracts';

const G = 9.81;

export interface SimOptions {
  seconds: number;
  /** Lift the whole car by this much before starting (drop test). */
  drop?: number;
  /** Drive torque per driven wheel (Nm, positive = forward through wheelDir). */
  driveTorque?: number;
  /** Seconds to wait before applying drive torque. */
  driveDelay?: number;
  /** Hold the car with the brakes (settle). */
  brakes?: boolean;
  configPath?: string;
  /** Called every `traceEvery` steps with the time, node positions and wheel states (debugging). */
  trace?: (t: number, pos: (id: string) => Vec3, wheels: { name: string; omega: number; load: number }[]) => void;
  traceEvery?: number;
  /** Integration step (default BeamNG's 1/2000 s). */
  dt?: number;
}

export interface SimResult {
  ok: boolean;
  nan: boolean;
  sag: number;
  maxSpeed: number;
  brokenBeams: number;
  deformedBeams: number;
  /** Displacement of the body centroid (m). */
  displacement: Vec3;
  /** z component of the body up vector at the end (1 = level). */
  upright: number;
  /** Mean ride-height drop per axle (m). */
  axleSag: { front: number; rear: number };
  lowestBodyZ: number;
  notes: string[];
  /** Final node positions (debugging / tests). */
  finalPositions?: Map<string, Vec3>;
  /** Per wheel at the end: spin (rad/s) and vertical tyre load (N). */
  wheels?: { name: string; omega: number; load: number; driven: boolean }[];
}

export function simulate(vehicle: BeamNGVehicle, opt: SimOptions): SimResult {
  const lv = loadVehicle(vehicle.files, opt.configPath ?? defaultConfig(vehicle.files));
  return simulateLoaded(lv, opt);
}

export function simulateLoaded(lv: LoadedVehicle, opt: SimOptions): SimResult {
  const DT = opt.dt ?? DT0;
  const notes: string[] = [];
  const ids = [...lv.nodes.keys()];
  const index = new Map(ids.map((id, i) => [id, i]));
  const N = ids.length;
  const x = new Float64Array(N * 3),
    v = new Float64Array(N * 3),
    f = new Float64Array(N * 3),
    m = new Float64Array(N),
    mu = new Float64Array(N),
    col = new Uint8Array(N);
  const lift = opt.drop ?? 0;
  ids.forEach((id, i) => {
    const n = lv.nodes.get(id)!;
    x[i * 3] = n.pos[0];
    x[i * 3 + 1] = n.pos[1];
    x[i * 3 + 2] = n.pos[2] + lift;
    m[i] = Math.max(0.05, n.mass);
    mu[i] = n.friction;
    col[i] = n.collision ? 1 : 0;
  });
  // fuel mass on fuel nodes
  const fuelNodes = ids.filter((id) => lv.nodes.get(id)!.engineGroups.includes('fuel'));
  const fuelKg = fuelKgOf(lv);
  for (const id of fuelNodes) m[index.get(id)!] += fuelKg / fuelNodes.length;

  // ---- beams ----
  const beams = lv.beams.filter((b) => index.has(b.a) && index.has(b.b));
  const B = beams.length;
  const ba = new Int32Array(B),
    bb = new Int32Array(B),
    kind = new Uint8Array(B), // 0 normal/hydro, 1 bounded, 2 support
    k = new Float64Array(B),
    c = new Float64Array(B),
    cr = new Float64Array(B),
    rest = new Float64Array(B),
    shortL = new Float64Array(B),
    longL = new Float64Array(B),
    limK = new Float64Array(B),
    limC = new Float64Array(B),
    limCR = new Float64Array(B),
    zone = new Float64Array(B),
    deform = new Float64Array(B),
    strength = new Float64Array(B),
    supportBreak = new Float64Array(B),
    broken = new Uint8Array(B),
    deformed = new Uint8Array(B);
  const groupOf = new Map<string, number[]>();
  beams.forEach((b, i) => {
    ba[i] = index.get(b.a)!;
    bb[i] = index.get(b.b)!;
    const L0 = v3.dist(lv.nodes.get(b.a)!.pos, lv.nodes.get(b.b)!.pos);
    kind[i] = b.kind === 'BOUNDED' ? 1 : b.kind === 'SUPPORT' ? 2 : 0;
    k[i] = b.k;
    c[i] = b.c;
    cr[i] = b.cRebound;
    rest[i] = b.precompressionRange !== undefined ? L0 + b.precompressionRange : L0 * b.precompression;
    const spawn = L0 * (b.kind === 'BOUNDED' ? b.precompression : 1);
    shortL[i] = b.shortBoundRange !== undefined ? spawn - b.shortBoundRange : spawn * (1 - b.shortBound);
    longL[i] = b.longBoundRange !== undefined ? spawn + b.longBoundRange : spawn * (1 + b.longBound);
    limK[i] = b.limitK;
    limC[i] = b.limitC;
    limCR[i] = b.limitCRebound;
    zone[i] = Math.max(1e-3, b.boundZone);
    deform[i] = b.deform >= FLT_MAX * 0.5 ? Infinity : b.deform;
    strength[i] = b.strength >= FLT_MAX * 0.5 ? Infinity : b.strength;
    supportBreak[i] = L0 * (1 + b.longBound);
    for (const g of b.breakGroups) {
      if (!groupOf.has(g)) groupOf.set(g, []);
      groupOf.get(g)!.push(i);
    }
  });
  const breakBeam = (i: number) => {
    if (broken[i]) return;
    broken[i] = 1;
    for (const g of beams[i].breakGroups) for (const j of groupOf.get(g) ?? []) broken[j] = 1;
  };

  // ---- torsionbars ----
  const tbs = lv.torsionbars
    .filter((t) => t.ids.every((id) => index.has(id)))
    .map((t) => ({ n: t.ids.map((id) => index.get(id)!) as [number, number, number, number], k: t.k, c: t.c, phi0: 0, prev: 0 }));

  // ---- slidenodes: a node constrained to a rail (chain of segments through the rail's link nodes) ----
  const slides = lv.slidenodes
    .filter((sn) => lv.rails[sn.rail] && index.has(sn.node) && lv.rails[sn.rail].links.length >= 2 && lv.rails[sn.rail].links.every((id) => index.has(id)))
    .map((sn) => ({ p: index.get(sn.node)!, rail: lv.rails[sn.rail].links.map((id) => index.get(id)!), k: Math.min(sn.spring, 3e6), c: 300 }));

  // ---- wheels ----
  const wheels = lv.wheels
    .filter((w) => index.has(w.node1) && index.has(w.node2))
    .map((w) => {
      const gm = generatedWheelMass(w);
      const mass = gm.tire + gm.hub;
      const i1 = index.get(w.node1)!,
        i2 = index.get(w.node2)!;
      m[i1] += mass / 2;
      m[i2] += mass / 2;
      const r = Number(w.props.radius);
      const psi = Number(w.props.pressurePSI ?? 30);
      const kT = 1.9e5 * Math.max(0.3, psi / 30) * Math.max(0.6, Number(w.props.tireWidth ?? 0.22) / 0.22);
      return {
        name: w.name,
        i1,
        i2,
        r,
        kT,
        cT: 1800,
        mu: Number(w.props.frictionCoef ?? 1),
        I: Math.max(0.3, mass * r * r * 0.7),
        omega: 0,
        dir: w.wheelDir,
        brake: Number(w.props.brakeTorque ?? 0) + Number(w.props.parkingTorque ?? 0),
        driven: lv.devices.some((d) => d.type === 'shaft' && d.props.connectedWheel === w.name),
        load: 0
      };
    });
  for (let i = 0; i < N; i++) if (!(m[i] > 0)) m[i] = 0.05;

  // body reference nodes: the main structure (part name ending in _body)
  const bodyIdx = ids.map((id, i) => [id, i] as const).filter(([id]) => lv.nodes.get(id)!.part.endsWith('_body') && !id.startsWith('cam_')).map(([, i]) => i);
  const centroid = (): Vec3 => {
    const s: Vec3 = [0, 0, 0];
    for (const i of bodyIdx) {
      s[0] += x[i * 3];
      s[1] += x[i * 3 + 1];
      s[2] += x[i * 3 + 2];
    }
    return v3.scale(s, 1 / Math.max(1, bodyIdx.length));
  };
  const c0 = centroid();
  const z0 = new Float64Array(bodyIdx.map((i) => x[i * 3 + 2]));
  for (const t of tbs) t.phi0 = t.prev = dihedral(x, t.n);

  const steps = Math.round(opt.seconds / DT);
  const driveFrom = Math.round((opt.driveDelay ?? 0) / DT);
  const kG = 2e5,
    gz = -G;
  let nan = false;
  for (let step = 0; step < steps; step++) {
    f.fill(0);
    for (let i = 0; i < N; i++) f[i * 3 + 2] += m[i] * gz;
    // beams
    for (let i = 0; i < B; i++) {
      if (broken[i]) continue;
      const a = ba[i] * 3,
        b = bb[i] * 3;
      const dx = x[b] - x[a],
        dy = x[b + 1] - x[a + 1],
        dz = x[b + 2] - x[a + 2];
      const L = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (L < 1e-9) continue;
      const ux = dx / L,
        uy = dy / L,
        uz = dz / L;
      const vr = (v[b] - v[a]) * ux + (v[b + 1] - v[a + 1]) * uy + (v[b + 2] - v[a + 2]) * uz;
      let fs = k[i] * (L - rest[i]);
      let fd = vr > 0 ? cr[i] * vr : c[i] * vr;
      if (kind[i] === 2) {
        if (L > supportBreak[i]) {
          breakBeam(i);
          continue;
        }
        if (L >= rest[i]) {
          fs = 0;
          fd = 0;
        }
      } else if (kind[i] === 1) {
        if (L < shortL[i]) {
          const e = shortL[i] - L;
          fs -= limK[i] * e * Math.min(1, e / zone[i]);
          if (vr < 0) fd += limC[i] * vr;
          else fd += limCR[i] * vr;
        } else if (L > longL[i]) {
          const e = L - longL[i];
          fs += limK[i] * e * Math.min(1, e / zone[i]);
          fd += (vr > 0 ? limCR[i] : limC[i]) * vr;
        }
      }
      if (k[i] > 0 && kind[i] !== 1) {
        const af = Math.abs(fs);
        if (af > strength[i]) {
          breakBeam(i);
          continue;
        }
        if (af > deform[i]) {
          // plastic flow: move the rest length so the spring force stays at the deform limit
          rest[i] = L - (Math.sign(fs) * deform[i]) / k[i];
          fs = Math.sign(fs) * deform[i];
          deformed[i] = 1;
        }
      }
      const F = fs + fd;
      f[a] += F * ux;
      f[a + 1] += F * uy;
      f[a + 2] += F * uz;
      f[b] -= F * ux;
      f[b + 1] -= F * uy;
      f[b + 2] -= F * uz;
    }
    // torsionbars
    for (const t of tbs) {
      const phi = dihedral(x, t.n);
      let d = phi - t.phi0;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      let w = phi - t.prev;
      w = Math.atan2(Math.sin(w), Math.cos(w)) / DT;
      t.prev = phi;
      dihedralForces(x, f, t.n, t.k * d + t.c * w);
    }
    // slidenodes
    for (const sl of slides) slideForces(sl, x, v, f);
    // wheels
    for (const wh of wheels) wheelForces(wh, x, v, f, step >= driveFrom ? opt.driveTorque ?? 0 : 0, opt.brakes === true, DT);
    // ground
    for (let i = 0; i < N; i++) {
      if (!col[i]) continue;
      const z = x[i * 3 + 2];
      if (z >= 0) continue;
      const vz = v[i * 3 + 2];
      let Nf = kG * m[i] * -z - 2 * 0.7 * Math.sqrt(kG) * m[i] * vz;
      if (Nf < 0) Nf = 0;
      f[i * 3 + 2] += Nf;
      const vx = v[i * 3],
        vy = v[i * 3 + 1];
      const vt = Math.hypot(vx, vy);
      const s = (mu[i] * Nf) / Math.max(vt, 0.1);
      f[i * 3] -= s * vx;
      f[i * 3 + 1] -= s * vy;
    }
    // integrate (semi-implicit Euler)
    for (let i = 0; i < N; i++) {
      const inv = DT / m[i];
      for (let d = 0; d < 3; d++) {
        const j = i * 3 + d;
        v[j] += f[j] * inv;
        x[j] += v[j] * DT;
      }
    }
    if (opt.trace && step % (opt.traceEvery ?? 100) === 0)
      opt.trace(step * DT, (id) => { const i = index.get(id)!; return [x[i * 3], x[i * 3 + 1], x[i * 3 + 2]]; }, wheels.map((w) => ({ name: w.name, omega: w.omega, load: w.load })));
    if (step % 200 === 0 && !Number.isFinite(x[0] + x[x.length - 1] + v[0])) {
      nan = true;
      break;
    }
  }
  for (let j = 0; j < x.length; j++)
    if (!Number.isFinite(x[j])) {
      nan = true;
      break;
    }
  let maxSpeed = 0;
  let fastest = '';
  for (let i = 0; i < N; i++) {
    const sp = Math.hypot(v[i * 3], v[i * 3 + 1], v[i * 3 + 2]);
    if (sp > maxSpeed) {
      maxSpeed = sp;
      fastest = ids[i];
    }
  }
  if (maxSpeed > 0.2) notes.push(`fastest node ${fastest} (${lv.nodes.get(fastest)?.part}) at ${maxSpeed.toFixed(2)} m/s`);
  const c1 = centroid();
  let sag = 0;
  bodyIdx.forEach((i, j) => (sag += z0[j] - x[i * 3 + 2] - lift));
  sag /= Math.max(1, bodyIdx.length);
  const axleSag = { front: 0, rear: 0 };
  for (const ax of ['F', 'R'] as const) {
    const ws = wheels.filter((w) => w.name.startsWith(ax));
    const yAx = ws.length ? ws.reduce((s, w) => s + lv.nodes.get(ids[w.i1])!.pos[1], 0) / ws.length : 0;
    const near = bodyIdx.map((i, j) => [i, j] as const).filter(([i]) => Math.abs(lv.nodes.get(ids[i])!.pos[1] - yAx) < 0.5);
    const s = near.reduce((acc, [i, j]) => acc + z0[j] - x[i * 3 + 2] - lift, 0) / Math.max(1, near.length);
    if (ax === 'F') axleSag.front = s;
    else axleSag.rear = s;
  }
  let upright = 1;
  if (lv.refNodes && index.has(lv.refNodes.ref) && index.has(lv.refNodes.up)) {
    const r = index.get(lv.refNodes.ref)! * 3,
      u = index.get(lv.refNodes.up)! * 3;
    const up = v3.norm([x[u] - x[r], x[u + 1] - x[r + 1], x[u + 2] - x[r + 2]]);
    const up0 = v3.norm(v3.sub(lv.nodes.get(lv.refNodes.up)!.pos, lv.nodes.get(lv.refNodes.ref)!.pos));
    upright = v3.dot(up, up0);
  }
  let lowest = Infinity;
  for (const i of bodyIdx) lowest = Math.min(lowest, x[i * 3 + 2]);
  const brokenBeams = broken.reduce((a, b) => a + b, 0);
  const deformedBeams = deformed.reduce((a, b) => a + b, 0);
  if (nan) notes.push('simulation diverged (NaN)');
  if (deformedBeams) notes.push(`${deformedBeams} beams deformed plastically`);
  if (brokenBeams) {
    const names = [...new Set(beams.filter((_, i) => broken[i]).map((b) => `${b.part}:${b.a}-${b.b}`))].slice(0, 6);
    notes.push(`broken: ${names.join(', ')}`);
  }
  const res: SimResult = {
    ok: !nan,
    nan,
    sag,
    maxSpeed,
    brokenBeams,
    deformedBeams,
    displacement: v3.sub(c1, c0).map((q) => q) as Vec3,
    upright,
    axleSag,
    lowestBodyZ: lowest,
    notes,
    wheels: wheels.map((w) => ({ name: w.name, omega: w.omega, load: w.load, driven: w.driven })),
    finalPositions: new Map(ids.map((id, i) => [id, [x[i * 3], x[i * 3 + 1], x[i * 3 + 2]] as Vec3]))
  };
  return res;
}

/** Penalty constraint pulling a node onto its rail (nearest segment, clamped to the ends); reaction goes to the segment's nodes. */
function slideForces(sl: { p: number; rail: number[]; k: number; c: number }, x: Float64Array, v: Float64Array, f: Float64Array): void {
  const p = sl.p * 3;
  let best = Infinity,
    bt = 0,
    ba = 0,
    bb = 0;
  for (let s = 0; s + 1 < sl.rail.length; s++) {
    const a = sl.rail[s] * 3,
      b = sl.rail[s + 1] * 3;
    const ax = x[b] - x[a],
      ay = x[b + 1] - x[a + 1],
      az = x[b + 2] - x[a + 2];
    const l2 = ax * ax + ay * ay + az * az || 1e-12;
    const t = Math.min(1, Math.max(0, ((x[p] - x[a]) * ax + (x[p + 1] - x[a + 1]) * ay + (x[p + 2] - x[a + 2]) * az) / l2));
    const ex = x[p] - (x[a] + t * ax),
      ey = x[p + 1] - (x[a + 1] + t * ay),
      ez = x[p + 2] - (x[a + 2] + t * az);
    const d = ex * ex + ey * ey + ez * ez;
    if (d < best) {
      best = d;
      bt = t;
      ba = a;
      bb = b;
    }
  }
  const a = ba,
    b = bb,
    t = bt;
  const ax = x[b] - x[a],
    ay = x[b + 1] - x[a + 1],
    az = x[b + 2] - x[a + 2];
  const al = Math.hypot(ax, ay, az) || 1;
  const ux = ax / al,
    uy = ay / al,
    uz = az / al;
  const ex = x[p] - (x[a] + t * ax),
    ey = x[p + 1] - (x[a + 1] + t * ay),
    ez = x[p + 2] - (x[a + 2] + t * az);
  // velocity relative to the rail point, with the sliding (axial) component removed
  let rx = v[p] - ((1 - t) * v[a] + t * v[b]),
    ry = v[p + 1] - ((1 - t) * v[a + 1] + t * v[b + 1]),
    rz = v[p + 2] - ((1 - t) * v[a + 2] + t * v[b + 2]);
  const ra = rx * ux + ry * uy + rz * uz;
  rx -= ra * ux;
  ry -= ra * uy;
  rz -= ra * uz;
  const Fx = -(sl.k * ex + sl.c * rx),
    Fy = -(sl.k * ey + sl.c * ry),
    Fz = -(sl.k * ez + sl.c * rz);
  f[p] += Fx;
  f[p + 1] += Fy;
  f[p + 2] += Fz;
  f[a] -= (1 - t) * Fx;
  f[a + 1] -= (1 - t) * Fy;
  f[a + 2] -= (1 - t) * Fz;
  f[b] -= t * Fx;
  f[b + 1] -= t * Fy;
  f[b + 2] -= t * Fz;
}

type Wheel = {
  i1: number;
  i2: number;
  r: number;
  kT: number;
  cT: number;
  mu: number;
  I: number;
  omega: number;
  dir: number;
  brake: number;
  driven: boolean;
  load: number;
};

function wheelForces(w: Wheel, x: Float64Array, v: Float64Array, f: Float64Array, drive: number, hold: boolean, dt: number): void {
  const a = w.i1 * 3,
    b = w.i2 * 3;
  const cx = (x[a] + x[b]) / 2,
    cy = (x[a + 1] + x[b + 1]) / 2,
    cz = (x[a + 2] + x[b + 2]) / 2;
  let ax = x[b] - x[a],
    ay = x[b + 1] - x[a + 1],
    az = x[b + 2] - x[a + 2];
  const al = Math.hypot(ax, ay, az) || 1;
  ax /= al;
  ay /= al;
  az /= al;
  // lowest point direction: -z projected onto the wheel plane
  // d = (-z) - ((-z)·a) a : direction from the hub to the lowest point of the tyre
  let dx = az * ax,
    dy = az * ay,
    dz = -1 + az * az;
  const dl = Math.hypot(dx, dy, dz) || 1;
  dx /= dl;
  dy /= dl;
  dz /= dl;
  const pz = cz + w.r * dz;
  const vcx = (v[a] + v[b]) / 2,
    vcy = (v[a + 1] + v[b + 1]) / 2,
    vcz = (v[a + 2] + v[b + 2]) / 2;
  let torque = w.driven ? drive * w.dir : 0;
  w.load = 0;
  if (pz < 0) {
    const pen = -pz;
    let Nf = w.kT * pen - w.cT * vcz;
    if (Nf < 0) Nf = 0;
    w.load = Nf;
    // rolling direction s = a × d
    const sx = ay * dz - az * dy,
      sy = az * dx - ax * dz;
    const surfX = vcx + w.omega * w.r * sx,
      surfY = vcy + w.omega * w.r * sy;
    const slip = Math.hypot(surfX, surfY);
    const k = (w.mu * Nf) / Math.max(slip, 0.3);
    const Fx = -k * surfX,
      Fy = -k * surfY;
    for (const n of [a, b]) {
      f[n] += Fx / 2;
      f[n + 1] += Fy / 2;
      f[n + 2] += Nf / 2;
    }
    torque += w.r * (Fx * sx + Fy * sy);
  }
  if (hold) {
    const lim = (Math.abs(w.omega) * w.I) / dt;
    torque -= Math.sign(w.omega) * Math.min(Math.max(w.brake, 500), lim * 0.5);
  }
  w.omega += (torque / w.I) * dt;
  void cx;
  void cy;
}

/** Dihedral angle of p1 about the axis p2→p3 relative to p4. */
export function dihedral(x: Float64Array, n: [number, number, number, number]): number {
  const p = n.map((i) => [x[i * 3], x[i * 3 + 1], x[i * 3 + 2]] as Vec3);
  const b1 = v3.sub(p[1], p[0]),
    b2 = v3.sub(p[2], p[1]),
    b3 = v3.sub(p[3], p[2]);
  const m1 = v3.cross(b1, b2),
    n1 = v3.cross(b2, b3);
  const lb = v3.len(b2);
  return Math.atan2(lb * v3.dot(b1, n1), v3.dot(m1, n1));
}

/** Applies forces for a torque g = dE/dφ about the dihedral (standard MD formulation). */
export function dihedralForces(x: Float64Array, f: Float64Array, n: [number, number, number, number], g: number): void {
  if (g === 0) return;
  const p = n.map((i) => [x[i * 3], x[i * 3 + 1], x[i * 3 + 2]] as Vec3);
  const b1 = v3.sub(p[1], p[0]),
    b2 = v3.sub(p[2], p[1]),
    b3 = v3.sub(p[3], p[2]);
  const m1 = v3.cross(b1, b2),
    n1 = v3.cross(b2, b3);
  const lb2 = v3.dot(b2, b2),
    lb = Math.sqrt(lb2);
  const mm = v3.dot(m1, m1),
    nn = v3.dot(n1, n1);
  if (mm < 1e-12 || nn < 1e-12 || lb < 1e-9) return;
  const f1 = v3.scale(m1, (g * lb) / mm);
  const f4 = v3.scale(n1, (-g * lb) / nn);
  const s1 = v3.dot(b1, b2) / lb2,
    s3 = v3.dot(b3, b2) / lb2;
  // force and moment balance: f2 = -f1 + t, f3 = -f4 - t with t = s3·f4 - s1·f1 (b1 = p2 - p1 convention)
  const t = v3.sub(v3.scale(f4, s3), v3.scale(f1, s1));
  const f2 = v3.add(v3.scale(f1, -1), t);
  const f3 = v3.sub(v3.scale(f4, -1), t);
  const all = [f1, f2, f3, f4];
  n.forEach((i, j) => {
    f[i * 3] += all[j][0];
    f[i * 3 + 1] += all[j][1];
    f[i * 3 + 2] += all[j][2];
  });
}
