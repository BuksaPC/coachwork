import { describe, expect, it } from 'vitest';
import { buildCar, createDefaultDesign } from '../src/core/pipeline';
import { inputFromCar } from '../src/analysis';
import { installFixture } from '../src/parts/catalog';
import { loadVehicle } from '../src/beamng';
import { estimateBeamngAero } from '../src/beamng/aero';
import type { Vec3 } from '../src/core/mesh';

const V = 100 / 3.6;
type Car = ReturnType<typeof buildCar>;

function make(template: string, wing = false): Car {
  const d = createDefaultDesign(template);
  if (wing) {
    const probe = buildCar(d, { quality: 'preview' });
    d.fixtures.push(...installFixture('sp_gt', probe.body.surface, d.fixtures));
  }
  return buildCar(d, { quality: 'preview' });
}
function predict(car: Car) {
  const lv = loadVehicle(car.vehicle.files, 'default.pc');
  const nodes = new Map<string, Vec3>([...lv.nodes].map(([id, n]) => [id, n.pos]));
  const L = car.body.surface.layout;
  const est = estimateBeamngAero(lv.triangles, nodes, V, { frontY: L.frontAxleY, rearY: L.rearAxleY });
  return { est, lv, input: inputFromCar(car) };
}

const cars = ['sedan', 'coupe', 'supercar'];
const cache = new Map<string, Car>();
const get = (t: string, w = false) => {
  const k = `${t}${w}`;
  if (!cache.has(k)) cache.set(k, make(t, w));
  return cache.get(k)!;
};

describe('BeamNG aero calibration', () => {
  it('predicted drag of default cars is within 10% of the analysis Cd*A', () => {
    for (const t of cars) {
      const { est, input } = predict(get(t));
      expect(Math.abs(est.cdA / input.cdA - 1), t).toBeLessThan(0.1);
    }
  });
  it('cars without aero fixtures write no liftCoef or stallAngle', () => {
    for (const t of cars) {
      const files = get(t).vehicle.files;
      for (const [name, text] of Object.entries(files)) if (name.endsWith('.jbeam')) expect(/"(liftCoef|stallAngle)"/.test(text), `${t} ${name}`).toBe(false);
    }
  });
  it('a GT wing makes rear downforce within 15% of the analysis, with the right sign', () => {
    for (const t of cars) {
      const base = predict(get(t)).est;
      const w = predict(get(t, true));
      const want = w.input.clARear - predict(get(t)).input.clARear;
      expect(want, t).toBeGreaterThan(0.2);
      const dRear = w.est.clARear - base.clARear; // positive = downforce
      expect(dRear, t).toBeGreaterThan(0);
      expect(Math.abs(dRear / want - 1), t).toBeLessThan(0.15);
      expect(Math.abs((w.est.clAFront - base.clAFront) / want), t).toBeLessThan(0.1); // stays on the rear axle
      expect(w.est.cdA / w.input.cdA, t).toBeGreaterThan(0.9);
      expect(w.est.cdA / w.input.cdA, t).toBeLessThan(1.1);
      const lifts = w.lv.triangles.filter((x) => x.liftCoef !== undefined);
      expect(lifts.length, t).toBeGreaterThan(0);
      for (const x of lifts) expect(x.stallAngle).toBeGreaterThan(0.5);
    }
  });
  it('is deterministic', () => {
    const a = make('coupe', true).vehicle.files;
    const b = make('coupe', true).vehicle.files;
    expect(a).toEqual(b);
  });
  it('prints the table', () => {
    const rows: string[] = [];
    for (const t of cars)
      for (const w of [false, true]) {
        const p = predict(get(t, w));
        rows.push(`${t}${w ? '+GT' : ''}: game Cd*A ${p.est.cdA.toFixed(3)} vs analysis ${p.input.cdA.toFixed(3)}; clA F ${p.est.clAFront.toFixed(3)}/R ${p.est.clARear.toFixed(3)} vs analysis ${p.input.clAFront.toFixed(3)}/${p.input.clARear.toFixed(3)}`);
      }
    console.log(rows.join('\n'));
  });
});
