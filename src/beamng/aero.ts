/**
 * Model of BeamNG's per-triangle aerodynamics, and the calibration that ties the exported dragCoef / liftCoef /
 * stallAngle to the analysis (src/analysis/aero.ts). Assumptions and sources: docs/beamng.md "Aerodynamics".
 *
 * Frame: BeamNG vehicle coordinates, the car drives toward -y, so the air moves toward +y relative to the car;
 * +z is up. Lift is reported positive = up, clA positive = downforce (the analysis convention).
 */
import type { Vec3 } from '../core/mesh';
import { AIR_DENSITY } from '../analysis/aero';

export interface AeroTri {
  a: string;
  b: string;
  c: string;
  props: Record<string, unknown>;
}
/** A loaded (loadVehicle) triangle carries the coefficients directly. */
export interface LoadedAeroTri {
  a: string;
  b: string;
  c: string;
  dragCoef?: number;
  liftCoef?: number;
  stallAngle?: number;
}
export const DEFAULT_DRAG_COEF = 10; // what the exporter writes as the sticky default
export const DEFAULT_STALL = 0.58; // BeamNG default (rad)

export interface AeroEstimate {
  /** Drag force along the airflow (N) at `airspeed`. */
  dragN: number;
  /** Lift forces (N, positive up), shared to the axles by longitudinal position of each triangle. */
  liftFrontN: number;
  liftRearN: number;
  /** Equivalent areas (m^2): Cd*A, and clA front/rear with downforce positive. */
  cdA: number;
  clAFront: number;
  clARear: number;
}
export interface AeroOptions {
  /** y of the front / rear axle (m); lift is split linearly between them and clamped outside. Default: min / max node y. */
  frontY?: number;
  rearY?: number;
  airDensity?: number;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const FLOW: Vec3 = [0, 1, 0];

/** Area, unit normal facing the oncoming air, and angle of attack (rad, 0 = parallel to the flow) of one triangle. */
export function triGeometry(p0: Vec3, p1: Vec3, p2: Vec3): { area: number; n: Vec3; alpha: number } | null {
  const c = cross(sub(p1, p0), sub(p2, p0));
  const len = Math.hypot(c[0], c[1], c[2]);
  if (len < 1e-12) return null;
  let n: Vec3 = [c[0] / len, c[1] / len, c[2] / len];
  if (dot(n, FLOW) > 0) n = [-n[0], -n[1], -n[2]]; // back faces count too: use the face the air hits
  return { area: len / 2, n, alpha: Math.asin(Math.min(1, -dot(n, FLOW))) };
}

/** Lift shape: sin(2a) up to the stall angle, then falling away (assumed; see docs). */
export function liftShape(alpha: number, stall: number): number {
  const s = Math.sin(2 * alpha);
  return alpha <= stall ? s : s * Math.max(0.3, 1 - (alpha - stall) / Math.max(0.1, stall));
}

/**
 * Predicts the aero forces BeamNG would apply to the exported triangles.
 * Per triangle (area A, angle of attack a to the flow, q = rho v^2 / 2):
 *   drag = q A (dragCoef/100) sin(a)           along the flow
 *   lift = q A (liftCoef/100) shape(a, stall)  perpendicular to the flow, toward the side opposite the face the air hits
 * liftCoef defaults to dragCoef, stallAngle to 0.58. No shadowing between triangles.
 */
export function estimateBeamngAero(tris: readonly (AeroTri | LoadedAeroTri)[], nodes: ReadonlyMap<string, Vec3> | Record<string, Vec3>, airspeed: number, opt: AeroOptions = {}): AeroEstimate {
  const pos = (id: string) => (nodes instanceof Map ? nodes.get(id) : (nodes as Record<string, Vec3>)[id]);
  const rho = opt.airDensity ?? AIR_DENSITY;
  const q = 0.5 * rho * airspeed * airspeed;
  let ys: number[] | null = null;
  const lo = () => {
    if (!ys) {
      const all = nodes instanceof Map ? [...nodes.values()] : Object.values(nodes);
      ys = all.length ? [Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[1]))] : [0, 1];
    }
    return ys;
  };
  const fy = opt.frontY ?? lo()[0],
    ry = opt.rearY ?? lo()[1];
  let drag = 0,
    lf = 0,
    lr = 0;
  for (const t of tris) {
    const p0 = pos(t.a),
      p1 = pos(t.b),
      p2 = pos(t.c);
    if (!p0 || !p1 || !p2) continue;
    const g = triGeometry(p0, p1, p2);
    if (!g) continue;
    const pr = ('props' in t ? t.props : t) as Record<string, unknown>;
    const dc = (typeof pr.dragCoef === 'number' ? pr.dragCoef : DEFAULT_DRAG_COEF) / 100;
    const lc = (typeof pr.liftCoef === 'number' ? pr.liftCoef : dc * 100) / 100;
    const stall = typeof pr.stallAngle === 'number' ? pr.stallAngle : DEFAULT_STALL;
    drag += q * g.area * dc * Math.sin(g.alpha);
    // force direction perpendicular to the flow, pushing away from the face the air hits: -n minus its flow component
    const push: Vec3 = [-g.n[0], -g.n[1] - -dot(g.n, FLOW) * FLOW[1], -g.n[2]];
    const pl = Math.hypot(push[0], push[1], push[2]);
    if (pl < 1e-9) continue;
    const lift = (q * g.area * lc * liftShape(g.alpha, stall) * push[2]) / pl; // z component
    const c = (p0[1] + p1[1] + p2[1]) / 3;
    const w = ry > fy ? Math.min(1, Math.max(0, (c - fy) / (ry - fy))) : 0.5; // 0 front .. 1 rear
    lf += lift * (1 - w);
    lr += lift * w;
  }
  const k = q > 0 ? 1 / q : 0;
  return { dragN: drag, liftFrontN: lf, liftRearN: lr, cdA: drag * k, clAFront: -lf * k, clARear: -lr * k };
}

/** Sane bounds (percent of a flat plate). Body panels are normally 5-20; wings in vanilla cars use 80-120 lift. */
export const BODY_COEF_RANGE: [number, number] = [1, 60];
export const FIXTURE_DRAG_RANGE: [number, number] = [1, 400];
export const FIXTURE_LIFT_RANGE: [number, number] = [5, 800];
export const CAL_SPEED = 100 / 3.6;
/** Warn when the body drag scale (calibrated / hand-set coefficient) leaves this band. */
export const SCALE_WARN: [number, number] = [0.4, 2.5];

export interface MutableTri extends AeroTri {
  props: Record<string, unknown>;
}
export interface CalibrateInput {
  /** Triangles of structure, panels and everything else that is not an aero fixture box. */
  bodyTris: MutableTri[];
  boxes: { tris: MutableTri[]; target: { dCdA: number; clAFront: number; clARear: number } }[];
  nodes: ReadonlyMap<string, Vec3>;
  /** Analysis Cd*A (body + fixtures) the exported car should reproduce. */
  targetCdA: number;
  frontY: number;
  rearY: number;
}
export interface CalibrateResult {
  /** Final multiplier applied to the body triangles' dragCoef (before clamping per triangle). */
  bodyScale: number;
  predicted: AeroEstimate;
  warnings: string[];
}
const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, v));
const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Sets liftCoef / stallAngle / dragCoef on the fixture box triangles from their analysis share, then scales the
 * body triangles' dragCoef so the predicted total Cd*A (100 km/h) equals `targetCdA`. Mutates triangle props.
 */
export function calibrateAero(inp: CalibrateInput): CalibrateResult {
  const warnings: string[] = [];
  const opt = { frontY: inp.frontY, rearY: inp.rearY };
  const est = (tris: readonly AeroTri[]) => estimateBeamngAero(tris, inp.nodes, CAL_SPEED, opt);
  for (const box of inp.boxes) {
    const unitProps = { dragCoef: 100, liftCoef: 100, stallAngle: 10 };
    for (const t of box.tris) t.props = { ...t.props, ...unitProps };
    const unit = est(box.tris);
    const unitLift = unit.clAFront + unit.clARear; // downforce per 100% lift coef
    const wantLift = box.target.clAFront + box.target.clARear;
    const alpha = Math.max(0, ...box.tris.map((t) => {
      const [a, b, c] = [inp.nodes.get(t.a), inp.nodes.get(t.b), inp.nodes.get(t.c)];
      return a && b && c ? (triGeometry(a, b, c)?.alpha ?? 0) : 0;
    }));
    const drag = unit.cdA > 1e-9 ? clamp((box.target.dCdA / unit.cdA) * 100, FIXTURE_DRAG_RANGE) : 10;
    let lift: number | undefined;
    if (wantLift > 0) {
      if (unitLift <= 1e-9) warnings.push('an aero fixture has no angle of attack, so it cannot make downforce in game');
      else {
        const need = (wantLift / unitLift) * 100;
        lift = clamp(need, FIXTURE_LIFT_RANGE);
        if (need > FIXTURE_LIFT_RANGE[1]) warnings.push(`an aero fixture needs liftCoef ${Math.round(need)} (capped at ${FIXTURE_LIFT_RANGE[1]}); its game downforce will be lower than the analysis`);
      }
    }
    for (const t of box.tris) {
      const props: Record<string, unknown> = { ...t.props, dragCoef: r2(drag) };
      delete props.liftCoef;
      delete props.stallAngle;
      if (lift !== undefined) {
        props.liftCoef = r2(lift);
        props.stallAngle = r2(clamp(alpha * 1.5, [DEFAULT_STALL, 1.2]));
      }
      t.props = props;
    }
  }
  const fixtureTris = inp.boxes.flatMap((b) => b.tris);
  const fixtureCdA = est(fixtureTris).cdA;
  const wantBody = inp.targetCdA - fixtureCdA;
  const base = inp.bodyTris.map((t) => (typeof t.props.dragCoef === 'number' ? t.props.dragCoef : DEFAULT_DRAG_COEF));
  let scale = 1;
  const apply = (s: number) => inp.bodyTris.forEach((t, i) => (t.props = { ...t.props, dragCoef: r2(clamp(base[i] * s, BODY_COEF_RANGE)) }));
  if (wantBody > 0 && inp.bodyTris.length) {
    apply(1);
    for (let it = 0; it < 6; it++) {
      const cur = est(inp.bodyTris).cdA;
      if (cur <= 1e-12) break;
      scale *= wantBody / cur;
      scale = Math.min(50, Math.max(0.02, scale));
      apply(scale);
    }
    if (scale < SCALE_WARN[0] || scale > SCALE_WARN[1]) warnings.push(`body dragCoef scale ${scale.toFixed(2)} is extreme (hand-set values are far from the analysis Cd*A)`);
  } else if (inp.bodyTris.length) warnings.push('fixture drag alone exceeds the analysis Cd*A; body dragCoef left unscaled');
  return { bodyScale: scale, predicted: est([...inp.bodyTris, ...fixtureTris]), warnings };
}
