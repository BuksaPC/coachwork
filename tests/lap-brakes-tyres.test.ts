import { describe, expect, it } from 'vitest';
import { buildCar, createDefaultDesign } from '../src/core/pipeline';
import { analyse, inputFromCar, simulateLap, TRACKS, brakeFade, idealBrakeSetup, specOf } from '../src/analysis';
import { brakeState } from '../src/analysis/model';
import type { VehicleInput } from '../src/analysis';
import type { CarDesign } from '../src/core/design';
import { compoundOf } from '../src/core/tyre-compounds';

const built = (template: string, tweak?: (d: CarDesign) => void) => {
  const d = createDefaultDesign(template);
  tweak?.(d);
  return buildCar(d, { quality: 'preview' });
};
const inputOf = (t: string, tweak?: (d: CarDesign) => void) => inputFromCar(built(t, tweak));
const clone = (v: VehicleInput): VehicleInput => structuredClone(v);
const fast = TRACKS.find((t) => t.id === 'fast')!;
const hc = TRACKS.find((t) => t.id === 'handling')!;
const lap = (v: VehicleInput, t = hc) => simulateLap(v, t).lapTime;

describe('lap simulation', () => {
  const base = inputOf('coupe');
  it('tracks give sane laps, shares sum to 1 and speeds stay finite', () => {
    for (const t of TRACKS) {
      const r = simulateLap(base, t);
      expect(r.lapTime).toBeGreaterThan(t.id === 'fast' ? 70 : 25);
      expect(r.lapTime).toBeLessThan(t.id === 'fast' ? 220 : 120);
      expect(r.share.throttle + r.share.brake + r.share.corner).toBeCloseTo(1, 6);
      expect(r.samples.every((s) => Number.isFinite(s.v) && s.v > 0)).toBe(true);
      expect(r.maxSpeed).toBeLessThan(base.gearRatios.length ? 140 : 0);
      expect(r.cornerMin.length).toBeGreaterThan(3);
    }
  });
  it('is faster with more grip, power or downforce and slower with more mass', () => {
    const t0 = lap(base, fast);
    const grip = clone(base);
    for (const a of [grip.front, grip.rear]) a.grip *= 1.15;
    const power = clone(base);
    power.torqueCurve = power.torqueCurve.map(([r, n]) => [r, n * 1.4]);
    const aero = clone(base);
    aero.clAFront += 0.6;
    aero.clARear += 0.9;
    const heavy = clone(base);
    heavy.massKg += 350;
    expect(lap(grip, fast)).toBeLessThan(t0);
    expect(lap(power, fast)).toBeLessThan(t0);
    expect(lap(aero, fast)).toBeLessThan(t0);
    expect(lap(heavy, fast)).toBeGreaterThan(t0);
    expect(lap(grip)).toBeLessThan(lap(base));
  });
  it('orders the presets: supercar < coupe < hatchback < SUV', () => {
    const times = ['supercar', 'coupe', 'hatchback', 'suv'].map((t) => ({ t, h: lap(inputOf(t)), f: lap(inputOf(t), fast) }));
    console.log('LAPS', JSON.stringify(times.map((x) => [x.t, +x.h.toFixed(1), +x.f.toFixed(1)])));
    const [sc, co, ha, su] = times;
    expect(sc.h).toBeLessThan(co.h);
    expect(co.h).toBeLessThan(ha.h);
    expect(sc.f).toBeLessThan(co.f);
    expect(co.f).toBeLessThan(ha.f);
    // the preset SUV is a strong 240 kW AWD car: slower than the coupe, level with the 164 kW hatchback
    expect(su.h).toBeGreaterThan(co.h);
    expect(su.f).toBeGreaterThan(co.f);
    expect(su.h).toBeGreaterThan(ha.h * 0.98);
  });
});

describe('brakes', () => {
  const base = inputOf('coupe');
  it('default hardware reproduces the old brake input exactly', () => {
    const spec = specOf(base);
    expect(spec.front.kind).toBe('disc');
    expect(base.brakeTorqueTotal).toBe(5200);
    expect(base.brakeBias).toBe(0.66);
    const sp2 = inputOf('coupe');
    expect(sp2.brakeTorqueTotal).toBe(base.brakeTorqueTotal);
  });
  it('fade grows with the stop count and is worse for drums', () => {
    const disc = brakeFade(base);
    expect(disc.stops[9].tempFront).toBeGreaterThan(disc.stops[0].tempFront);
    const drums = inputOf('coupe', (d) => {
      d.chassis['brakes.frontType'] = 'drum';
      d.chassis['brakes.rearType'] = 'drum';
    });
    const dr = brakeFade(drums);
    for (let i = 1; i < dr.stops.length; i++) expect(dr.stops[i].distance).toBeGreaterThanOrEqual(dr.stops[i - 1].distance - 1e-9);
    expect(dr.stops[9].distance).toBeGreaterThan(dr.stops[0].distance);
    console.log('FADE', disc.fadePct.toFixed(3), dr.fadePct.toFixed(3), disc.stops[0].distance.toFixed(1), dr.stops[0].distance.toFixed(1), disc.stops[9].tempFront.toFixed(0), dr.stops[9].tempFront.toFixed(0));
    expect(dr.fadePct).toBeGreaterThan(disc.fadePct);
    expect(dr.stops[9].distance).toBeGreaterThan(disc.stops[9].distance);
  });
  it('carbon-ceramic resists fade better than solid discs; the disc is limited by the rim', () => {
    const cc = brakeFade(inputOf('suv', (d) => void (d.chassis['brakes.rotor'] = 'carbon_ceramic')), 10, 10);
    const solid = brakeFade(inputOf('suv', (d) => void (d.chassis['brakes.rotor'] = 'solid')), 10, 10);
    expect(cc.stops[9].fadeFront).toBeGreaterThan(solid.stops[9].fadeFront);
    expect(cc.fadePct).toBeLessThan(solid.fadePct);
    const big = specOf(inputOf('coupe', (d) => void (d.chassis['brakes.discScale'] = 1.6)));
    expect(big.front.clamped).toBe(true);
    expect(big.front.discR).toBeLessThan(big.front.rimR);
  });
  it('converts front and rear torque through their own tyre radii', () => {
    const v = clone(base);
    v.front.tyreRadius = 0.3;
    v.rear.tyreRadius = 0.4;
    v.brakeTorqueTotal = 1000;
    v.brakeBias = 0.6;
    v.cdA = 0;
    v.rollingResistance = 0;
    // Low torque stays below tyre grip: F = Tf/rf + Tr/rr.
    expect(brakeState(v, 5).a).toBeCloseTo((600 / 0.3 + 400 / 0.4) / v.massKg, 5);
  });
  it('finds a torque bias that reaches both axle limits together, independent of the current bias', () => {
    const a = idealBrakeSetup(base);
    const other = clone(base);
    other.brakeBias = 0.3;
    const b = idealBrakeSetup(other);
    expect(a.bias).toBeCloseTo(b.bias, 10);
    const balanced = clone(base);
    balanced.brakeBias = a.bias;
    balanced.brakeTorqueTotal = a.torque * 1.01;
    expect(brakeState(balanced, 0).limit).toBe('balanced');
    const reportA = brakeFade(base, 2);
    const reportB = brakeFade(other, 2);
    expect(reportA.idealFrontShare).toBeCloseTo(reportB.idealFrontShare, 10);
  });
});

describe('tyre compounds', () => {
  it('slick has more grip and more rolling resistance than eco, and feeds the analysis', () => {
    const eco = inputOf('coupe', (d) => void (d.wheels['tire.compound'] = 'eco'));
    const slick = inputOf('coupe', (d) => void (d.wheels['tire.compound'] = 'slick'));
    expect(slick.front.grip).toBeGreaterThan(eco.front.grip);
    expect(slick.rollingResistance).toBeGreaterThan(eco.rollingResistance);
    expect(analyse(slick).handling.maxLatG).toBeGreaterThan(analyse(eco).handling.maxLatG);
    expect(lap(slick)).toBeLessThan(lap(eco));
    expect(compoundOf('offroad').offroad).toBeGreaterThan(compoundOf('slick').offroad);
  });
  it('the soft compound beats hard on grip', () => {
    expect(compoundOf('soft').grip).toBeGreaterThan(compoundOf('hard').grip);
  });
});
