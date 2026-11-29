/**
 * Ratings 0-100, Automation-style, each a weighted mean of components. A component is one measurable input scaled
 * linearly between a poor and a good value, so the UI can list which inputs drive the number. See docs/stats.md.
 */
import type { CarLayout, EngineSpec, TireSpec } from '../core/contracts';
import type { CarDesign } from '../core/design';
import type { Analysis } from '../analysis/types';
import type { Economy } from './fuel';

export const RATING_IDS = ['drivability', 'sportiness', 'comfort', 'prestige', 'safety', 'practicality', 'utility', 'offroad', 'reliability', 'economy', 'environmental'] as const;
export type RatingId = (typeof RATING_IDS)[number];

export interface Component {
  label: string;
  /** The input value as shown to the user. */
  value: string;
  /** 0..1 */
  score: number;
  weight: number;
}
export interface Rating {
  id: RatingId;
  label: string;
  value: number;
  components: Component[];
}

export interface RatingInput {
  a: Analysis;
  design: CarDesign;
  layout: CarLayout;
  spec: EngineSpec;
  wheels: { front: TireSpec; rear: TireSpec };
  chassis: Record<string, unknown>;
  drivetrain: Record<string, unknown>;
  interior: Record<string, unknown>;
  massKg: number;
  doors: number;
  economy: Economy;
  /** Engine emissions index (1 = untreated petrol, lower is cleaner), when known. */
  emissionsIndex?: number;
}

export const LABELS: Record<RatingId, string> = {
  drivability: 'Drivability', sportiness: 'Sportiness', comfort: 'Comfort', prestige: 'Prestige', safety: 'Safety', practicality: 'Practicality',
  utility: 'Utility', offroad: 'Off-road', reliability: 'Reliability', economy: 'Economy', environmental: 'Environmental'
};

/** 0..1, linear from `bad` (0) to `good` (1); works whichever is larger. */
export const scale = (x: number, bad: number, good: number) => Math.min(1, Math.max(0, (x - bad) / (good - bad)));
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const vol = (b: { min: number[]; max: number[] }) => Math.max(0, (b.max[0] - b.min[0]) * (b.max[1] - b.min[1]) * (b.max[2] - b.min[2]));
const f = (x: number, d = 1) => x.toFixed(d);

export function cargoLitres(L: CarLayout): number { return 1000 * 0.6 * vol(L.trunk as never); }

/** Approach and departure angles (degrees) from the floor-pan height and the overhangs, assuming a centred body. */
export function overhangAngles(L: CarLayout): { approach: number; departure: number; frontOverhang: number; rearOverhang: number } {
  const fo = Math.max(0.3, L.length / 2 + L.frontAxleY), ro = Math.max(0.3, L.length / 2 - L.rearAxleY);
  const rf = L.wheelRadiusFront, rr = L.wheelRadiusRear;
  const ang = (h: number, over: number, r: number) => (Math.atan2(h, Math.max(0.15, over - 0.9 * r)) * 180) / Math.PI;
  return { approach: ang(L.floorZ, fo, rf), departure: ang(L.floorZ, ro, rr), frontOverhang: fo, rearOverhang: ro };
}

const GEARBOX_EASE: Record<string, number> = { manual: 0.55, sequential: 0.35, dct: 0.85, automatic: 1, cvt: 0.95 };
const SUSP_ARTIC: Record<string, number> = { solid_axle_leaf: 0.85, solid_axle_coil: 0.9, double_wishbone: 0.6, multilink: 0.5, macpherson: 0.4, torsion_beam: 0.3, pushrod: 0.1 };
const UTILITY_FIXTURES = new Set(['tow_hitch', 'roof_rack', 'roof_rails', 'roof_box', 'rear_ladder', 'tow_hook', 'spare_wheel', 'bull_bar']);

/**
 * Interior trim level 0-1 from the interior parameters: seat grade, dash instruments and screen, console, steering wheel,
 * shifter and carpet. A roll cage counts against it (stripped, not luxurious). No money involved.
 */
export function interiorTrim(ix: Record<string, unknown>): number {
  const pick = (t: Record<string, number>, k: unknown, d: string) => t[typeof k === 'string' && k in t ? k : d];
  const front = pick({ none: 0, bench: 0.3, bucket: 0.5, racing: 0.4, comfort: 1 }, ix['seats.front'], 'comfort');
  const rear = pick({ none: 0, bench: 0.5, bucket: 0.6, racing: 0.4, comfort: 1 }, ix['seats.rear'], 'bench');
  const gauges = ix['dash.gauges'] === 'digital' ? 1 : ix['dash.gauges'] === 'none' ? 0 : 0.5;
  const wheel = pick({ round: 0.4, flat: 0.6, racing: 0.5, yoke: 1 }, ix['steering.style'], 'round');
  const shift = pick({ none: 0, manual: 0.3, sequential: 0.6, auto: 0.8 }, ix['shifter'], 'manual');
  const cage = ix['cage'] === 'full' ? 0.5 : ix['cage'] === 'half' ? 0.2 : 0;
  const score = 0.28 * front + 0.12 * rear + 0.18 * gauges + 0.18 * (ix['dash.screen'] === false ? 0 : 1) + 0.06 * (ix['console.show'] === false ? 0 : 1)
    + 0.06 * wheel + 0.04 * shift + 0.08 * (ix['floor.carpet'] === false ? 0 : 1);
  return Math.max(0, Math.min(1, score - cage * 0.3));
}

export function rate(i: RatingInput): Rating[] {
  const { a, spec: e, layout: L, chassis: ch, drivetrain: dt, interior: ix } = i;
  const h = a.handling, p = a.performance;
  const ev = !!e.electric;
  const drive = a.input.drive;
  const gb = ev ? 'ev' : str(dt['gearbox.type'], 'manual');
  const lowRange = dt['transfer.lowRange'] === true;
  const kmh = p.topSpeed * 3.6;
  const mean = (x: number, y: number) => (x + y) / 2;
  const ride = mean(h.ride.front.freq, h.ride.rear.freq);
  const zeta = mean(h.ride.front.zetaBump, h.ride.rear.zetaBump);
  const sidewall = mean(i.wheels.front.radius - i.wheels.front.rimRadius, i.wheels.rear.radius - i.wheels.rear.rimRadius);
  const gc = L.floorZ;
  const ang = overhangAngles(L);
  const cargo = cargoLitres(L);
  const rearSeats = str(ix['seats.rear'], 'bench');
  const lowTorque = ev ? 1 : Math.min(1, (a.input.torqueCurve.reduce((best, [r, t]) => (Math.abs(r - 2000) < Math.abs(best[0] - 2000) ? [r, t] : best), [1e9, 0])[1]) / Math.max(1, e.peakTorque.nm));
  const turning = L.wheelbase / Math.sin((Math.min(60, Math.max(15, num(ch['steering.lock'], 34))) * Math.PI) / 180);
  const cruiseRpm = a.input.gearRatios.length ? (33.3 / a.input.front.tyreRadius) * a.input.gearRatios[a.input.gearRatios.length - 1] * 30 / Math.PI : 0;
  const nvh = ev ? 10 : e.nvh?.score ?? 40;
  const structure = str(ch['structure.type'], 'monocoque'), material = str(ch['structure.material'], 'hss');
  const aids = (ch['esc.enabled'] === false ? 0 : 0.5) + (ch['tcs.enabled'] === false ? 0 : 0.2) + (ch['brakes.abs'] === false ? 0 : 0.3);
  const rearSusp = str(ch['rear.suspension'], 'macpherson'), frontSusp = str(ch['front.suspension'], 'macpherson');
  const lockedDiff = ['front', 'rear', 'centre'].some((k) => ['locked', 'lsd', 'torsen'].includes(str(dt[`diff.${k}.type`])) && (k === 'centre' ? drive === 'AWD' : k === 'front' ? drive !== 'RWD' : drive !== 'FWD'));
  const fullLocker = ['front', 'rear', 'centre'].some((k) => str(dt[`diff.${k}.type`]) === 'locked');
  const utilFixtures = i.design.fixtures.filter((x) => UTILITY_FIXTURES.has(x.type)).length;
  const engineUnits = ev ? 0.5 : scale(e.cylinders, 3, 12);
  const trim = interiorTrim(ix);
  const warnings = e.warnings.length;
  const range = i.economy.rangeKm;

  const C = (label: string, value: string, score: number, weight: number): Component => ({ label, value, score, weight });
  const comps: Record<RatingId, Component[]> = {
    drivability: [
      C('Understeer gradient', `${f(h.kLow, 2)} deg/g`, h.kLow < 0 ? 0.1 : 1 - Math.min(1, Math.abs(h.kLow - 1.8) / 3.5), 2),
      C('Driver aids (ESC, TCS, ABS)', `${Math.round(aids * 100)} %`, aids, 1.5),
      C('Gearbox ease', ev ? 'single speed' : gb, GEARBOX_EASE[gb] ?? 1, 1.5),
      C('Low-rpm torque', `${Math.round(lowTorque * 100)} % of peak at 2000 rpm`, scale(lowTorque, 0.55, 1), 1),
      C('Power not overwhelming', `${f(p.powerToWeight, 0)} kW/t`, scale(p.powerToWeight, 450, 150), 1),
      C('Steering', `${f(num(ch['steering.ratio'], 14.5), 1)}:1${ch['steering.power'] === false ? ', unassisted' : ''}`, (1 - Math.min(1, Math.abs(num(ch['steering.ratio'], 14.5) - 15) / 8)) * (ch['steering.power'] === false ? 0.5 : 1), 1),
      C('Turning circle', `${f(turning * 2, 1)} m`, scale(turning, 7, 5.4), 1)
    ],
    sportiness: [
      C('Power to weight', `${f(p.powerToWeight, 0)} kW/t`, scale(p.powerToWeight, 40, 300), 2),
      C('0-100 km/h', p.t0to100 ? `${f(p.t0to100)} s` : 'n/a', p.t0to100 ? scale(p.t0to100, 12, 3) : 0, 2),
      C('Cornering grip', `${f(h.maxLatG, 2)} g`, scale(h.maxLatG, 0.7, 1.4), 2),
      C('Braking 100-0', `${f(p.brake100.distance, 0)} m`, scale(p.brake100.distance, 50, 32), 1),
      C('Top speed', `${f(kmh, 0)} km/h`, scale(kmh, 160, 330), 1),
      C('Roll control', `${f(h.rollGradient, 1)} deg/g`, scale(h.rollGradient, 6, 1.5), 1)
    ],
    comfort: [
      C('Ride frequency', `${f(ride, 2)} Hz`, 1 - Math.min(1, Math.max(0, ride - 1.15) / 1.1) - (ride < 0.8 ? Math.min(0.4, (0.8 - ride)) : 0), 2.5),
      C('Damping ratio', f(zeta, 2), 1 - Math.min(1, Math.abs(zeta - 0.35) / 0.35), 1.5),
      C('Engine smoothness', ev ? 'electric' : `NVH ${f(nvh, 0)}/100`, 1 - nvh / 100, 1.5),
      C('Cruise revs', ev ? 'n/a' : `${f(cruiseRpm, 0)} rpm at 120 km/h`, ev ? 1 : scale(cruiseRpm, 4500, 2000), 1),
      C('Seats', `${str(ix['seats.front'], 'comfort')} / ${rearSeats}`, ({ comfort: 1, bench: 0.8, bucket: 0.55, racing: 0.2, none: 0 } as Record<string, number>)[str(ix['seats.front'], 'comfort')] * 0.7 + 0.3 * ({ comfort: 1, bench: 0.8, bucket: 0.5, racing: 0.2, none: 0.4 } as Record<string, number>)[rearSeats], 1.5),
      C('Tyre sidewall', `${f(sidewall * 1000, 0)} mm`, scale(sidewall, 0.07, 0.13), 1),
      C('Trim', `${ix['floor.carpet'] === false ? 'no carpet' : 'carpet'}${ix['dash.screen'] === false ? '' : ', screen'}`, (ix['floor.carpet'] === false ? 0 : 0.6) + (ix['dash.screen'] === false ? 0 : 0.4), 0.5),
      C('Adaptive or air suspension', `${ch['dampers.adaptive'] === true ? 'adaptive' : 'passive'}${str(ch['front.springType']) === 'air' ? ', air' : ''}`, (ch['dampers.adaptive'] === true ? 0.6 : 0) + (str(ch['front.springType']) === 'air' ? 0.4 : 0), 0.7)
    ],
    prestige: [
      C('Power', `${f(e.peakPower.kw, 0)} kW`, scale(e.peakPower.kw, 80, 600), 3),
      C('Engine character', ev ? `${e.electric!.motorCount} motor` : `${e.cylinders} cyl`, engineUnits, 1),
      C('Materials', material.replace('_', ' '), ({ mild_steel: 0, hss: 0.25, aluminium: 0.6, carbon: 1 } as Record<string, number>)[material] ?? 0.25, 1.5),
      C('Interior trim level', `${Math.round(trim * 100)} %`, trim, 2.5),
      C('Size', `${f(L.length, 2)} m`, scale(L.length, 3.6, 5.4), 1),
      C('Top speed', `${f(kmh, 0)} km/h`, scale(kmh, 170, 340), 0.5)
    ],
    safety: [
      C('Structure', `${structure}, ${material.replace('_', ' ')}`, (({ monocoque: 0.75, ladder: 0.45, spaceframe: 0.6, tub: 0.95 } as Record<string, number>)[structure] ?? 0.7) * 0.5 + (({ mild_steel: 0.5, hss: 0.8, aluminium: 0.75, carbon: 1 } as Record<string, number>)[material] ?? 0.7) * 0.5, 2),
      C('Crash strength', `${f(num(ch['structure.crashStrength'], 1), 2)}x`, scale(num(ch['structure.crashStrength'], 1), 0.5, 1.6), 1.5),
      C('Mass', `${Math.round(i.massKg)} kg`, scale(i.massKg, 800, 2000), 1),
      C('Driver aids (ESC, TCS, ABS)', `${Math.round(aids * 100)} %`, aids, 2),
      C('Braking 100-0', `${f(p.brake100.distance, 0)} m`, scale(p.brake100.distance, 55, 33), 1.5),
      C('Stable at the limit', h.limitBalance, h.limitBalance === 'oversteer' ? 0.2 : h.kLow < 0 ? 0.2 : 1, 1.5),
      C('Centre of gravity', `${f(a.input.cogHeight * 1000, 0)} mm`, scale(a.input.cogHeight, 0.7, 0.45), 1),
      C('Roll cage', str(ix['cage'], 'none'), ix['cage'] === 'full' ? 1 : ix['cage'] === 'half' ? 0.5 : 0, 0.5),
      C('Front overhang crumple', `${f(ang.frontOverhang, 2)} m`, scale(ang.frontOverhang, 0.6, 1.1), 0.7)
    ],
    practicality: [
      C('Boot volume', `${f(cargo, 0)} L`, scale(cargo, 100, 600), 2),
      C('Rear seats', rearSeats, ({ bench: 1, comfort: 1, bucket: 0.6, racing: 0.3, none: 0 } as Record<string, number>)[rearSeats], 2),
      C('Doors', `${i.doors}`, scale(i.doors, 2, 5), 1),
      C('Range', `${f(range, 0)} km`, scale(range, ev ? 200 : 350, ev ? 600 : 900), 1.5),
      C('Length (parking)', `${f(L.length, 2)} m`, scale(L.length, 5.0, 3.6), 1),
      C('Width', `${f(L.width, 2)} m`, scale(L.width, 2.0, 1.65), 0.7),
      C('Ground clearance', `${f(gc * 1000, 0)} mm`, scale(gc, 0.1, 0.18), 0.8)
    ],
    utility: [
      C('Torque', `${f(e.peakTorque.nm, 0)} Nm`, scale(e.peakTorque.nm, 150, 800), 2),
      C('Load space', `${f(cargo, 0)} L`, scale(cargo, 200, 1500), 2),
      C('Frame', structure, ({ ladder: 1, spaceframe: 0.5, monocoque: 0.55, tub: 0.3 } as Record<string, number>)[structure] ?? 0.5, 1.5),
      C('Rear axle', rearSusp.replace(/_/g, ' '), rearSusp === 'solid_axle_leaf' ? 1 : rearSusp === 'solid_axle_coil' ? 0.8 : rearSusp === 'pushrod' ? 0.1 : rearSusp === 'torsion_beam' ? 0.5 : 0.35, 1),
      C('Brakes for the mass', `${f(num(ch['brakes.torque'], 5200) / i.massKg, 1)} Nm/kg`, scale(num(ch['brakes.torque'], 5200) / i.massKg, 3, 8), 1),
      C('Wheelbase', `${f(L.wheelbase, 2)} m`, scale(L.wheelbase, 2.4, 3.6), 0.7),
      C('Tow and carry fixtures', `${utilFixtures}`, scale(utilFixtures, 0, 3), 1),
      C('Low range or AWD', lowRange ? 'low range' : drive, lowRange ? 1 : drive === 'AWD' ? 0.6 : 0.2, 0.7)
    ],
    offroad: [
      C('Ground clearance', `${f(gc * 1000, 0)} mm`, scale(gc, 0.12, 0.3), 2.5),
      C('Approach angle', `${f(ang.approach, 0)} deg`, scale(ang.approach, 10, 35), 1.5),
      C('Departure angle', `${f(ang.departure, 0)} deg`, scale(ang.departure, 10, 30), 1.5),
      C('Driven wheels', `${drive}${lowRange ? ' + low range' : ''}`, Math.min(1, ({ AWD: 0.65, RWD: 0.25, FWD: 0.15 } as Record<string, number>)[drive] + (lowRange ? 0.35 : 0)), 3),
      C('Locking differentials', fullLocker ? 'locker fitted' : lockedDiff ? 'limited slip' : 'open', fullLocker ? 1 : lockedDiff ? 0.5 : 0, 1.5),
      C('Axle articulation', `${frontSusp.replace(/_/g, ' ')} / ${rearSusp.replace(/_/g, ' ')}`, mean(SUSP_ARTIC[frontSusp] ?? 0.4, SUSP_ARTIC[rearSusp] ?? 0.4), 1.5),
      C('Tyre sidewall', `${f(sidewall * 1000, 0)} mm`, scale(sidewall, 0.08, 0.15), 1),
      C('Torque', `${f(e.peakTorque.nm, 0)} Nm`, scale(e.peakTorque.nm, 150, 600), 0.7),
      C('Mass', `${Math.round(i.massKg)} kg`, scale(i.massKg, 2300, 1000), 0.5),
      C('Frame', structure, structure === 'ladder' ? 0.9 : structure === 'tub' ? 0.5 : 0.4, 0.5)
    ],
    reliability: [
      C('Engine reliability', `${f(e.reliability, 0)}/100`, e.reliability / 100, 3),
      C('Forced induction', e.turbo ? `${e.turbo.count}x turbo` : e.supercharger ? 'supercharger' : 'none', e.turbo ? 1 - 0.18 * e.turbo.count : e.supercharger ? 0.85 : 1, 1),
      C('Gearbox', gb, ({ manual: 1, automatic: 0.85, cvt: 0.7, sequential: 0.65, dct: 0.7, ev: 1 } as Record<string, number>)[gb] ?? 0.8, 1),
      C('Driveline complexity', `${drive}${lowRange ? ' + low range' : ''}`, drive === 'AWD' ? 0.8 : 1, 0.7),
      C('Suspension complexity', `${frontSusp.replace(/_/g, ' ')}${str(ch['front.springType']) === 'air' || str(ch['front.springType']) === 'hydropneumatic' ? ', ' + str(ch['front.springType']) : ''}${ch['dampers.adaptive'] === true ? ', adaptive' : ''}`, Math.max(0, 1 - ((SUSP_ARTIC[frontSusp] === undefined ? 0 : ({ pushrod: 0.5, multilink: 0.15, double_wishbone: 0.1 } as Record<string, number>)[frontSusp] ?? 0) + (['air', 'hydropneumatic'].includes(str(ch['front.springType'])) ? 0.35 : 0) + (ch['dampers.adaptive'] === true ? 0.15 : 0))), 1),
      C('Engine layout', ev ? 'few moving parts' : `${e.cylinders} cyl`, ev ? 1 : e.cylinders > 8 ? 0.7 : 1 - 0.04 * Math.max(0, e.cylinders - 4), 0.7),
      C('Engine warnings', `${warnings}`, Math.max(0, 1 - 0.25 * warnings), 0.7)
    ],
    economy: [
      C(ev ? 'Energy use' : 'Fuel use', ev ? `${f(i.economy.kwh100, 1)} kWh/100 km` : `${f(i.economy.l100, 1)} L/100 km`, ev ? scale(i.economy.kwh100, 26, 12) : scale(i.economy.l100, 14, 3.5), 4.5),
      C('Highway use', ev ? `${f(i.economy.highway.kwh100, 1)} kWh/100 km` : `${f(i.economy.highway.l100, 1)} L/100 km`, ev ? scale(i.economy.highway.kwh100, 28, 13) : scale(i.economy.highway.l100, 12, 3.5), 2),
      C('Range', `${f(range, 0)} km`, scale(range, ev ? 150 : 250, ev ? 700 : 1000), 1),
      C('Mass (tyres, brakes, wear)', `${Math.round(i.massKg)} kg`, scale(i.massKg, 2200, 800), 1)
    ],
    environmental: [
      C('CO2', ev ? `${f(i.economy.co2Lifecycle, 0)} g/km incl. grid` : `${f(i.economy.co2, 0)} g/km`, scale(i.economy.co2Lifecycle, 300, 0), 4),
      C('Exhaust treatment', ev ? 'none needed' : i.emissionsIndex === undefined ? 'n/a' : `index ${f(i.emissionsIndex, 2)}`, ev ? 1 : i.emissionsIndex === undefined ? 0.5 : scale(i.emissionsIndex, 1.5, 0.2), 2.5),
      C('Mass (resources)', `${Math.round(i.massKg)} kg`, scale(i.massKg, 2200, 800), 1),
      C('Engine size', ev ? 'n/a' : `${f(e.displacementL, 1)} L`, ev ? 1 : scale(e.displacementL, 6, 1), 1),
      C('Fuel', ev ? 'electric' : e.fuel, ev ? 1 : ({ gasoline: 0.5, diesel: 0.45, e85: 0.75, methanol: 0.6 } as Record<string, number>)[e.fuel] ?? 0.5, 1.5)
    ]
  };

  return RATING_IDS.map((id) => {
    const cs = comps[id];
    const w = cs.reduce((t, c) => t + c.weight, 0);
    const base = (100 * cs.reduce((t, c) => t + c.weight * c.score, 0)) / w;
    return { id, label: LABELS[id], value: Math.round(Math.min(100, Math.max(0, base))), components: cs };
  });
}
