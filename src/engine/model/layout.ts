/** Layout mechanics, independent of the dyno solver. No engine-name/output corrections. */
import type { EngineSpec } from '../../core/contracts';
import { firingPattern, unusualLayout, type EngineCfg } from '../config';

export interface LayoutDynamics {
  nvh: NonNullable<EngineSpec['nvh']>;
  incremental: boolean;
  crankStations: number;
  damperMassKg: number;
  damperInertia: number;
  frictionBar: number;
  coolingBurden: number;
  reliabilityPenalty: number;
  warnings: string[];
}

/** RMS vector amplitude of a harmonic, using its cosine/sine coefficients (no angular sampling). */
const rms = (a: number[]) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / 2);
const DEG = Math.PI / 180;

export function layoutDynamics(c: EngineCfg): LayoutDynamics {
  const incremental = unusualLayout(c);
  const warnings: string[] = [];
  const phases = new Map<number, number>();
  const pattern = firingPattern(c);
  let angle = 0;
  pattern.order.forEach((n, i) => { phases.set(n, angle * DEG); angle += pattern.intervals[i]; });
  const stations = Math.max(...c.rows.map(r => r.cyls.length * (r.staggered ? .6 : 1)));
  const crankLength = Math.max(.001, c.spacing, ...c.rows.map(r => {
    const y = r.cyls.map(q => q.y);
    return Math.max(...y) - Math.min(...y) + c.spacing;
  }));
  // Piston + one-third rod: geometric mass proxies, shared material trends with engineMass().
  const piston = .43 * (c.bore / .086) ** 3 * (c.pistons === 'forged' ? .88 : c.pistons === 'hypereutectic' ? .97 : 1);
  const rod = .58 * c.rodLength / .15 * (c.bore / .086) ** 2.5 * (c.rods === 'titanium' ? .62 : 1);
  const recip = (piston + rod / 3) * (c.fuel.diesel ? 1.25 : 1);
  const radius = c.stroke / 2;
  const forceScale = recip * radius * (3000 * Math.PI / 30) ** 2;
  const f: number[][] = [], m: number[][] = [];
  for (const harmonic of [1, 2]) {
    const force = [0, 0, 0, 0], couple = [0, 0, 0, 0];
    for (const row of c.rows) for (const q of row.cyls) {
      // Narrow staggered rows have two physical bore directions despite sharing a head/mesh row.
      const phi = row.phi + (row.staggered ? Math.sign(q.lat) * 7.5 * DEG : 0);
      const theta = phases.get(q.n) ?? 0;
      const k = harmonic === 1 ? 1 : radius / c.rodLength;
      const co = k * Math.cos(harmonic * theta), si = k * Math.sin(harmonic * theta);
      const x = Math.sin(phi), z = Math.cos(phi);
      force[0] += x * co; force[1] += x * si;
      force[2] += z * co; force[3] += z * si;
      // r x F, crank axis Y. Cylinder row coordinates already include bank rod offsets.
      couple[0] += q.y * z * co; couple[1] += q.y * z * si;
      couple[2] -= q.y * x * co; couple[3] -= q.y * x * si;
    }
    f.push(force); m.push(couple);
  }
  const primary = rms(f[0]), secondary = rms(f[1]);
  const primaryCouple = rms(m[0]), secondaryCouple = rms(m[1]);
  const raw = (primary + secondary + 2 * (primaryCouple + secondaryCouple) / crankLength) / c.cyl;
  // Balance shafts cannot cancel every spatial couple or the combustion torque reaction.
  const residual = c.balance ? (.35 * primary + .15 * secondary
    + (primaryCouple + secondaryCouple) / crankLength) / c.cyl : raw;
  const score = (v: number) => Math.round(1000 * (1 - Math.exp(-3 * v))) / 10;
  const mean = 720 / pattern.intervals.length;
  const unevenness = Math.sqrt(pattern.intervals.reduce((s, d) => s + (d / mean - 1) ** 2, 0) / pattern.intervals.length);
  // Journal stiffness GJ/L with a web-compliance factor; two-lump crank modal inertia.
  // This is an advisory first-mode estimate, not a measured Campbell diagram.
  const diameter = .55 * c.bore + .012;
  const shear = c.crank === 'cast' ? 45e9 : c.crank === 'forged' ? 80e9 : 82e9;
  const stiffness = shear * Math.PI * diameter ** 4 / (32 * crankLength) * .08;
  const stationMass = 2.9 * c.spacing / .1 * c.stroke / .09;
  const modalInertia = c.cyl * (.5 * stationMass * (.6 * radius) ** 2 + .25 * recip * radius ** 2);
  const critical = c.layout === 'rotary' ? 0 : Math.round(Math.sqrt(stiffness / Math.max(.0001, modalInertia)) * 30 / Math.PI / 2 / 50) * 50;
  const long = stations > 6;
  const damperMassKg = incremental && long ? .8 + .12 * stations : 0;
  const damperInertia = .5 * damperMassKg * (.7 * c.bore) ** 2;
  const smallBore = Math.max(0, .086 / Math.max(.02, c.bore) - 1);
  const coolingBurden = incremental ? .06 * Math.max(0, stations - 6) / 6
    + (['w', 'vr'].includes(c.layout) ? .08 * Math.max(0, c.cyl - 8) / 8 : 0)
    + (c.layout === 'flat' ? .04 * Math.max(0, c.cyl - 6) / 6 : 0) : 0;
  const nvh: NonNullable<EngineSpec['nvh']> = {
    score: c.layout === 'rotary' ? 0 : score(residual), unbalancedScore: c.layout === 'rotary' ? 0 : score(raw),
    primaryForceN: forceScale * primary, secondaryForceN: forceScale * secondary,
    primaryCoupleNm: forceScale * primaryCouple, secondaryCoupleNm: forceScale * secondaryCouple,
    firingUnevenness: unevenness, crankLengthM: crankLength, torsionalCriticalRPM: critical,
    // Delta omega / omega ~ torque * gapTime / (I * omega); report needed inertia, don't silently fit a flywheel.
    recommendedInertia: c.dispL * .035 * (1 + unevenness) * Math.max(...pattern.intervals) / 180,
    hardwareCostIndex: c.cyl * (4 + c.valves) + c.rows.length * 8,
    warnings
  };
  if (nvh.score > 12 && c.layout !== 'rotary') warnings.push(`Vibration NVH ${nvh.score}/100 (higher is rougher): primary/secondary piston forces and rocking couples load the mounts and bearings. ${c.balance ? 'Balance shafts cancel part, not all, of this motion and add mass/friction.' : 'No balance shafts: expect shaking and reduced bearing life.'}`);
  if (unevenness > .02) warnings.push(`Uneven firing (${pattern.intervals.map(d => d.toFixed(1)).join(' / ')} degrees): longer gaps need flywheel inertia; torque pulses shock the drivetrain and reduce reliability.`);
  if (long && c.layout !== 'rotary') warnings.push(`Long crankshaft (${crankLength.toFixed(2)} m): torsional critical speed ~${critical} rpm; keep sustained revs below ~${Math.round(critical * .85 / 50) * 50} rpm. ${damperMassKg ? 'A torsional damper is included, adding mass and drag; it does not remove the resonance.' : 'A tuned torsional damper is needed; critical speed is advisory.'}`);
  if (incremental && smallBore > .2) warnings.push('Many small cylinders: more ring perimeter and chamber wall area per litre increase friction and heat loss; more bearings, valves and fasteners add mass, cost and failure sites.');
  if (incremental && c.dispL / c.cyl > 1) warnings.push('Large individual cylinders: long flame travel and large bore increase knock demand, slow combustion and limit useful rpm; heavy pistons increase vibration.');
  if (coolingBurden > .01) warnings.push('Long/crowded cylinder rows need careful middle-cylinder coolant distribution and oil galleries/returns; local hot spots and oil pressure loss reduce durability.');
  const inertia = .5 * c.flywheel * .145 ** 2 + .006 * c.cyl;
  // Bearing load scales with reciprocating inertia force / bearing projected area.
  const loadFactor = Math.min(3, Math.max(0, recip / .62 * radius / .043
    * (c.redline / 6000) ** 2 * (.086 / Math.max(.02, c.bore)) ** 2));
  const shock = unevenness * Math.min(2, nvh.recommendedInertia / Math.max(.02, inertia));
  return {
    nvh, incremental, crankStations: stations, damperMassKg, damperInertia,
    // Ring perimeter/volume scales as 1/bore; bearing/shaft drag is additional to legacy Chen–Flynn.
    frictionBar: incremental ? .3 * smallBore + .018 * nvh.score / 100 + (damperMassKg ? .015 : 0) : 0,
    coolingBurden,
    reliabilityPenalty: incremental ? 22 * residual * loadFactor + 9 * shock + 12 * coolingBurden
      + 100 * (1 - Math.exp(-.003 * Math.max(0, c.cyl - 12))) : 0,
    warnings
  };
}
