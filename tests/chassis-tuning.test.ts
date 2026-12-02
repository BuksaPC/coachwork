import { describe, expect, it } from 'vitest';
import { buildCar, createDefaultDesign } from '../src/core/pipeline';
import { inputFromCar } from '../src/analysis';
import { archBumpClearance, TUNE_TARGETS, tuneChassis, turningDiameter, type TuneMode } from '../src/analysis/chassis-tuning';
import { G, rideAxle } from '../src/analysis/model';

describe('chassis tuning helpers', () => {
  const design = createDefaultDesign('coupe');
  const input = inputFromCar(buildCar(design, { quality: 'preview' }));

  it('comfort, sport and track set their requested ride frequencies and damping ratios', () => {
    for (const mode of Object.keys(TUNE_TARGETS) as TuneMode[]) {
      const patch = tuneChassis(input, mode);
      const target = TUNE_TARGETS[mode];
      for (const [name, load, hz] of [
        ['front', input.frontFrac * input.massKg * G, target.frontHz],
        ['rear', (1 - input.frontFrac) * input.massKg * G, target.rearHz]
      ] as const) {
        const axle = { ...input[name], springNm: Number(patch[`${name}.springRate`]) * 1000, bumpDamp: Number(patch[`${name}.damperBump`]), reboundDamp: Number(patch[`${name}.damperRebound`]) };
        const ride = rideAxle(axle, load);
        expect(ride.freq, `${mode} ${name} frequency`).toBeCloseTo(hz, 1);
        expect(ride.zetaBump, `${mode} ${name} bump`).toBeCloseTo(target.bumpZeta, 1);
        expect(ride.zetaRebound, `${mode} ${name} rebound`).toBeCloseTo(target.reboundZeta, 1);
        expect(patch[`${name}.antiRollBarOn`]).toBe(true);
        expect(Number(patch[`${name}.antiRollBar`])).toBeGreaterThan(0);
      }
    }
  });

  it('reports a realistic kerb turning diameter and reacts in the right direction', () => {
    const base = turningDiameter(2.7, 1.55, 34);
    expect(base).toBeGreaterThan(9);
    expect(base).toBeLessThan(11);
    expect(turningDiameter(2.7, 1.55, 45)).toBeLessThan(base);
    expect(turningDiameter(3.2, 1.55, 34)).toBeGreaterThan(base);
  });

  it('combines wheel gap, wheelhouse depth and ride-height offset for bump clearance', () => {
    const d = createDefaultDesign('coupe');
    const c0 = archBumpClearance(d, 'front');
    d.chassis['front.rideHeight'] = 0.025;
    expect(archBumpClearance(d, 'front')).toBeCloseTo(c0 + 0.025, 8);
    d.body.values['layout.wheels'] = 'open';
    expect(archBumpClearance(d, 'front')).toBe(Infinity);
  });
});
