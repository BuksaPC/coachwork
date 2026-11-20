/** Portions derived from engine-sim by AngeTheGreat (Ange Yaghi), MIT. See THIRD_PARTY_NOTICES.md. */
/** Ideal-gas control volumes. SI throughout: kg, J, m³, Pa, K, s. */
export const R = 287, GAMMA = 1.32, CV = R / (GAMMA - 1), CP = CV + R;
export const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
export class Gas {
  mass: number;
  energy: number;
  fresh: number;
  constructor(public volume: number, p: number, t: number, fresh = 1, public reservoir = false) {
    this.mass = p * volume / (R * t);
    this.energy = this.mass * CV * t;
    this.fresh = this.mass * fresh;
  }
  get temperature() { return this.energy / (this.mass * CV); }
  get pressure() { return (GAMMA - 1) * this.energy / this.volume; }
  /** Exact adiabatic volume change; returns boundary work delivered by gas. */
  resize(volume: number) {
    const before = this.energy;
    this.energy *= (this.volume / volume) ** (GAMMA - 1);
    this.volume = volume;
    return before - this.energy;
  }
}
const critical = (2 / (GAMMA + 1)) ** (GAMMA / (GAMMA - 1));
const sonic = Math.sqrt(GAMMA) * (2 / (GAMMA + 1)) ** ((GAMMA + 1) / (2 * (GAMMA - 1)));
/** Bidirectional isentropic orifice flow (kg/s); area includes discharge coefficient. */
export function massFlow(a: Gas, b: Gas, area: number): number {
  if (area <= 0 || a.pressure === b.pressure) return 0;
  const forward = a.pressure > b.pressure, source = forward ? a : b, sink = forward ? b : a;
  const ratio = clamp(sink.pressure / source.pressure, 0, 1);
  const f = ratio <= critical ? sonic : Math.sqrt(2 * GAMMA / (GAMMA - 1) * (ratio ** (2 / GAMMA) - ratio ** ((GAMMA + 1) / GAMMA)));
  return (forward ? 1 : -1) * area * source.pressure / Math.sqrt(R * source.temperature) * f;
}
/** Conservative enthalpy/species exchange, with a positivity-preserving donor CFL limit. */
export function transfer(a: Gas, b: Gas, kg: number): number {
  const source = kg >= 0 ? a : b, sink = kg >= 0 ? b : a;
  const dm = Math.min(Math.abs(kg), source.mass * 0.15);
  const energy = dm * CP * source.temperature;
  const fresh = dm * source.fresh / source.mass;
  if (!source.reservoir) { source.mass -= dm; source.energy -= energy; source.fresh -= fresh; }
  if (!sink.reservoir) { sink.mass += dm; sink.energy += energy; sink.fresh += fresh; }
  return Math.sign(kg) * dm;
}
/** Lumped acoustic inertance coupled to compressible volume compliance (not an rpm tuning multiplier). */
export class Pipe {
  flow = 0;
  constructor(public area: number, public length: number, public loss: number) {}
  step(a: Gas, b: Gas, dt: number) {
    const rho = (a.mass / a.volume + b.mass / b.volume) / 2;
    const resistance = this.loss * Math.abs(this.flow) / (2 * rho * this.area ** 2);
    this.flow = (this.flow + dt * this.area / this.length * (a.pressure - b.pressure))
      / (1 + dt * this.area / this.length * resistance);
    const cap = this.area * Math.min(a.pressure / Math.sqrt(R * a.temperature), b.pressure / Math.sqrt(R * b.temperature));
    this.flow = clamp(this.flow, -cap, cap);
    const moved = transfer(a, b, this.flow * dt);
    this.flow = moved / dt;
  }
}
/** Quasi-steady valves must not numerically overshoot pressure equilibrium in a single explicit step. */
export function valveFlow(a: Gas, b: Gas, area: number, dt: number): number {
  const rate = massFlow(a, b, area);
  const source = rate >= 0 ? a : b;
  const compliance = (a.reservoir ? 0 : 1 / a.volume) + (b.reservoir ? 0 : 1 / b.volume);
  const equalizingMass = Math.abs(a.pressure - b.pressure) / Math.max(1e-12, (GAMMA - 1) * CP * source.temperature * compliance);
  return transfer(a, b, Math.sign(rate) * Math.min(Math.abs(rate * dt), equalizingMass));
}
