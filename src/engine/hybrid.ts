/** Hybrid e-machine helpers shared by the engine simulation, BeamNG export, analysis and charts. */
import type { EngineSpec } from '../core/contracts';

/** Motor torque (Nm) at a motor speed: the curve, and zero once the motor passes its maximum speed. */
export function motorTorqueAt(h: NonNullable<EngineSpec['hybrid']>, rpm: number): number {
  const c = h.assistTorqueCurve ?? h.motorTorqueCurve;
  if (!c?.length || rpm > h.motorMaxRpm) return 0;
  if (rpm <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) {
    if (rpm <= c[i][0]) {
      const [x0, y0] = c[i - 1], [x1, y1] = c[i];
      return x1 === x0 ? y1 : y0 + ((y1 - y0) * (rpm - x0)) / (x1 - x0);
    }
  }
  return c[c.length - 1][1];
}

/** Strategy table: share of the motor curve used at full throttle, and the part-load share the battery alone may drive (economy). */
export const HYBRID_STRATEGY: Record<string, { assist: number; evShare: number; label: string }> = {
  assist: { assist: 1, evShare: 0.03, label: 'max assist' },
  balanced: { assist: 0.82, evShare: 0.12, label: 'balanced' },
  charge: { assist: 0.55, evShare: 0, label: 'charge-sustaining' },
  ev: { assist: 0.75, evShare: 0.4, label: 'EV priority' }
};
/** Seconds of full assist the usable battery window has to sustain (a 0-100 style pull plus margin). */
export const ASSIST_BURST_S = 30;
/** Fraction of the pack that assist may draw (the rest is reserve): mild packs are tiny and kept shallow. */
export const ASSIST_WINDOW = { mild: 0.25, full: 0.4, plugin: 0.6 } as const;

export interface HybridOutput {
  /** Motor contribution at each rpm of the combustion torque curve (Nm, kW), with the strategy's assist share applied. */
  motorTorque: [number, number][];
  motorPower: [number, number][];
  /** Combustion plus motor. */
  systemTorque: [number, number][];
  systemPower: [number, number][];
  peakPower: { kw: number; rpm: number };
  peakTorque: { nm: number; rpm: number };
}

/**
 * Combined output of the combustion engine and the e-machine against engine speed: the one source for the live chart, the readout and the stats.
 * A motor on the crank turns at engine speed; an e-axle motor is shown at the same speed axis (its own gearing is not modelled in this view,
 * the drivetrain analysis does that). `scale` is an optional per-rpm factor (e.g. the failure envelope) applied to the motor part.
 */
export function hybridOutput(spec: EngineSpec, scale: (rpm: number) => number = () => 1): HybridOutput | undefined {
  const h = spec.hybrid;
  if (!h || !h.motorTorqueCurve?.length) return undefined;
  const motorTorque = spec.torqueCurve.map(([r]) => [r, motorTorqueAt(h, r) * scale(r)] as [number, number]);
  const motorPower = motorTorque.map(([r, t]) => [r, (t * r) / 9549] as [number, number]);
  const systemTorque = spec.torqueCurve.map(([r, t], i) => [r, t + motorTorque[i][1]] as [number, number]);
  const systemPower = spec.powerCurve.map(([r, p], i) => [r, p + (motorPower[i]?.[1] ?? 0)] as [number, number]);
  const top = (c: [number, number][]) => c.reduce((a, b) => (b[1] > a[1] ? b : a), c[0]);
  const live = <T extends [number, number]>(c: T[]) => { const w = c.filter(([r]) => r <= spec.redlineRPM); return w.length ? w : c; };
  const [pr, pk] = top(live(systemPower)), [tr, tn] = top(live(systemTorque));
  return { motorTorque, motorPower, systemTorque, systemPower, peakPower: { kw: pk, rpm: pr }, peakTorque: { nm: tn, rpm: tr } };
}
