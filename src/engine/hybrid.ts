/** Hybrid e-machine helpers shared by the engine simulation, BeamNG export, analysis and charts. */
import type { EngineSpec } from '../core/contracts';

/** Motor torque (Nm) at a motor speed: the curve, and zero once the motor passes its maximum speed. */
export function motorTorqueAt(h: NonNullable<EngineSpec['hybrid']>, rpm: number): number {
  const c = h.motorTorqueCurve;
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
