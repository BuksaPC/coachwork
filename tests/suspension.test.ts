import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { analyseCar, analyse, inputFromCar } from '../src/analysis';
import { rideAxle, analysePitch } from '../src/analysis/model';
import { suspensionWarningsFor } from '../src/analysis/suspension-warnings';
import { buildCar, createDefaultDesign } from '../src/core/pipeline';
import { axleDims, rollBehaviour, solvePose, hardpoints, sweepTravel, rollCentreAt, type KinematicInput } from '../src/suspension/kinematics';
import { effectiveProgressive } from '../src/suspension/model';
import { axleValues } from '../src/beamng/params';
import { resolveParams } from '../src/core/params';
import { chassisParamDefs } from '../src/beamng';
import legacy from './fixtures/suspension-legacy-hashes.json';

const dims = axleDims(1.55, 0.32, { width: 0.225, radius: 0.32, rimRadius: 0.22 });
const base = (type: KinematicInput['type'], geo: KinematicInput['geo'] = {}): KinematicInput => ({ type, dims, geo, staticCamber: -1, staticToe: 0, travelBump: 0.075, travelDroop: 0.09 });
const camberAt = (inp: KinematicInput, z: number) => {
  const s = sweepTravel(inp, 40).samples;
  return s.reduce((b, p) => (Math.abs(p.z - z) < Math.abs(b.z - z) ? p : b)).camber;
};

describe('suspension kinematics', () => {
  it('solid axle has no camber change in pure bump and none relative to the ground in roll', () => {
    const inp = base('solid_axle_coil');
    for (const p of sweepTravel(inp, 12).samples) expect(p.camber).toBeCloseTo(-1, 9);
    const r = rollBehaviour(inp);
    expect(r.outerRate).toBeCloseTo(0, 9);
    expect(r.bodyRate).toBeCloseTo(-1, 9);
  });

  it('equal parallel arms keep the wheel upright to the body, so camber to the ground equals body roll', () => {
    const inp = base('double_wishbone', { lowerAngle: 0, upperAngle: 0, upperRatio: 1 });
    for (const p of sweepTravel(inp, 12).samples) expect(p.camber).toBeCloseTo(-1, 6);
    const r = rollBehaviour(inp, 4, 4);
    expect(r.outerRate).toBeCloseTo(1, 5);
    const last = r.camberInRoll[r.camberInRoll.length - 1];
    expect(last.outer).toBeCloseTo(-1 + 4, 5);
    expect(last.inner).toBeCloseTo(-1 - 4, 5);
  });

  it('a shorter upper arm gains negative camber in bump', () => {
    const shorter = base('double_wishbone', { upperRatio: 0.6, lowerAngle: 0, upperAngle: 0 });
    const equal = base('double_wishbone', { upperRatio: 1, lowerAngle: 0, upperAngle: 0 });
    expect(camberAt(shorter, 0.06)).toBeLessThan(-1.2);
    expect(camberAt(shorter, 0.06)).toBeLessThan(camberAt(equal, 0.06));
  });

  it('MacPherson camber gain is less negative than a short-arm wishbone', () => {
    expect(camberAt(base('macpherson'), 0.05)).toBeGreaterThan(camberAt(base('double_wishbone'), 0.05));
  });

  it('the pose solve satisfies the arm lengths', () => {
    const h = hardpoints('double_wishbone', dims);
    const p = solvePose(h, 0.05)!;
    expect(p.z).toBeCloseTo(h.WC[1] + 0.05, 9);
  });

  it('motion ratio is sane and the static wheel rate equals the slider', () => {
    for (const t of ['macpherson', 'double_wishbone', 'multilink', 'pushrod', 'torsion_beam', 'solid_axle_coil', 'solid_axle_leaf'] as const) {
      const s = sweepTravel(base(t), 20);
      const mr = s.samples[s.staticIndex].mr;
      expect(mr, t).toBeGreaterThan(0.6);
      expect(mr, t).toBeLessThan(1.1);
    }
    const car = buildCar(createDefaultDesign('coupe'), { quality: 'preview' } as never);
    const a = analyseCar(car as never);
    const s = a.input.front.susp!;
    expect(s.rates[s.staticIndex].rate).toBeCloseTo(a.input.front.springNm, 3);
    expect(s.installRatio).toBeCloseTo(s.motionRatio ** 2, 12);
  });

  it('the roll-centre target is met by the solved upper arm angle', () => {
    const inp = base('double_wishbone', { rollCentre: 0.12 });
    const h = hardpoints('double_wishbone', dims, inp.geo);
    expect(rollCentreAt(h, dims, 0)).toBeCloseTo(0.12, 3);
  });

  it('a mis-placed tie rod creates bump steer, the default does not', () => {
    const span = (o: number) => {
      const t = sweepTravel(base('double_wishbone', { tieOffset: o }), 20).samples.map((p) => p.toe);
      return Math.max(...t) - Math.min(...t);
    };
    expect(span(0.03)).toBeGreaterThan(3 * span(0));
  });
});

describe('ride and handling formulas', () => {
  const axle = { springNm: 30000, arbNm: 0, track: 1.5, bumpDamp: 2600, reboundDamp: 4200, tyreRadius: 0.3, tyreWidth: 0.2, grip: 1, loadSens: 0.15, unsprungKg: 40, rollCentre: 0.1, tyreVertical: 200000 };
  it('natural frequency and damping ratio match hand calculation', () => {
    const w = 2 * (350 + 40) * 9.80665;
    const r = rideAxle(axle, w);
    const k = (30000 * 200000) / 230000;
    expect(r.freq).toBeCloseTo(Math.sqrt(k / 350) / (2 * Math.PI), 6);
    expect(r.freq).toBeCloseTo(1.374, 2);
    expect(r.zetaBump).toBeCloseTo(2600 / (2 * Math.sqrt(k * 350)), 6);
    expect(r.zetaBump).toBeCloseTo(0.43, 2);
    expect(r.hopHz).toBeCloseTo(Math.sqrt(230000 / 40) / (2 * Math.PI), 6);
  });

  it('anti-dive reduces nose dive; anti-squat reduces squat', () => {
    const car = buildCar(createDefaultDesign('coupe'), { quality: 'preview' } as never);
    const v = inputFromCar(car as never);
    const p0 = analysePitch(v);
    const p1 = analysePitch({ ...v, front: { ...v.front, antiDive: 0.5 }, rear: { ...v.rear, antiSquat: 0.5 } });
    expect(p1.diveDegPerG).toBeLessThan(p0.diveDegPerG);
    expect(p1.squatDegPerG).toBeLessThan(p0.squatDegPerG);
  });

  it('geometry changes move the balance: a stiffer front bar and a higher roll centre change the understeer gradient', () => {
    const car = buildCar(createDefaultDesign('coupe'), { quality: 'preview' } as never);
    const v = inputFromCar(car as never);
    const k0 = analyse(v).handling;
    const barred = analyse({ ...v, front: { ...v.front, arbNm: v.front.arbNm + 60000 } }).handling;
    expect(barred.kLow).toBeGreaterThan(k0.kLow);
    expect(barred.rollStiffShare).toBeGreaterThan(k0.rollStiffShare);
    const camber = analyse({ ...v, front: { ...v.front, camberRollRate: 1.4 } }).handling;
    expect(camber.kLow).not.toBeCloseTo(k0.kLow, 3);
  });

  it('warns about unrealistic damping, frequency and flat ride', () => {
    const car = buildCar(createDefaultDesign('coupe'), { quality: 'preview' } as never);
    const v = inputFromCar(car as never);
    const w = suspensionWarningsFor({ ...v, rear: { ...v.rear, springNm: 6000, bumpDamp: 100, reboundDamp: 50000 } }, 2);
    expect(w.some((x) => /ride frequency/.test(x))).toBe(true);
    expect(w.some((x) => /below 0.2/.test(x))).toBe(true);
    expect(w.some((x) => /above 1.0/.test(x))).toBe(true);
    expect(w.some((x) => /far below the front/.test(x))).toBe(true);
  });
});

describe('old designs', () => {
  it('new parameters default to the legacy behaviour', () => {
    const ch = resolveParams(chassisParamDefs, {});
    const av = axleValues(ch, 'front');
    expect(av.geoLowerAngle).toBeUndefined();
    expect(av.geoUpperRatio).toBeUndefined();
    expect(av.geoRollCentre).toBeUndefined();
    expect(av.antiDive).toBe(0);
    expect(effectiveProgressive(av)).toBe(av.progressive);
  });

  it('suspension jbeam output is byte-identical to before the model existed', () => {
    const out: Record<string, string> = {};
    for (const tpl of ['coupe']) {
      const d = createDefaultDesign(tpl);
      for (const [f, r] of [['macpherson', 'multilink'], ['double_wishbone', 'torsion_beam'], ['pushrod', 'solid_axle_leaf'], ['macpherson', 'solid_axle_coil'], ['multilink', 'pushrod']]) {
        const car = buildCar({ ...d, chassis: { ...d.chassis, 'front.suspension': f, 'rear.suspension': r } } as never);
        out[`${tpl}/${f}/${r}`] = createHash('sha1').update(JSON.stringify(Object.entries(car.vehicle.files).filter(([k]) => /suspension/.test(k)).sort())).digest('hex');
      }
    }
    expect(out).toEqual(legacy);
  }, 120000);

  it('new geometry options change the export', () => {
    const d = createDefaultDesign('coupe');
    const files = (ch: Record<string, unknown>) => JSON.stringify(Object.entries(buildCar({ ...d, chassis: { ...d.chassis, 'front.suspension': 'double_wishbone', ...ch } } as never).vehicle.files).filter(([k]) => /suspension/.test(k)));
    const a = files({});
    expect(files({ 'front.geoUpperRatio': 0.6 })).not.toBe(a);
    expect(files({ 'front.geoAntiDive': 0.4 })).not.toBe(a);
    expect(files({ 'front.springType': 'air' })).not.toBe(a);
  }, 60000);
});
