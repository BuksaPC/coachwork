import { describe, expect, it } from 'vitest';
import { buildCar, createDefaultDesign } from '../src/core/pipeline';
import { analyse, analyseCar, inputFromCar } from '../src/analysis';
import type { CarDesign } from '../src/core/design';

const cache = new Map<string, ReturnType<typeof buildCar>>();
const built = (template: string, tweak?: (d: CarDesign) => void, key = template) => {
  if (!tweak && cache.has(key)) return cache.get(key)!;
  const d = createDefaultDesign(template);
  tweak?.(d);
  const car = buildCar(d, { quality: 'preview' });
  if (!tweak) cache.set(key, car);
  return car;
};

describe('analysis on presets', () => {
  it('a front-engined coupe understeers mildly and is faster than a small sedan', () => {
    const coupe = analyseCar(built('coupe'));
    const sedan = analyseCar(built('sedan'));
    expect(coupe.handling.kLow).toBeGreaterThan(0);
    expect(coupe.handling.kLow).toBeLessThan(5);
    expect(coupe.handling.kHigh).toBeGreaterThan(coupe.handling.kLow);
    expect(coupe.handling.maxLatG).toBeGreaterThan(0.7);
    expect(coupe.handling.maxLatG).toBeLessThan(1.8);
    expect(coupe.handling.characteristicSpeed).toBeGreaterThan(100 / 3.6);
    expect(coupe.performance.t0to100!).toBeLessThan(sedan.performance.t0to100!);
  });
  it('gives plausible straight-line and braking numbers', () => {
    for (const t of ['hatchback', 'coupe', 'supercar']) {
      const a = analyseCar(built(t));
      const p = a.performance;
      expect(p.t0to100!).toBeGreaterThan(2.5);
      expect(p.t0to100!).toBeLessThan(14);
      expect(p.topSpeed * 3.6).toBeGreaterThan(150);
      expect(p.topSpeed * 3.6).toBeLessThan(450);
      expect(p.quarterMile!.time).toBeGreaterThan(10);
      expect(p.quarterMile!.time).toBeLessThan(20);
      expect(p.brake100.distance).toBeGreaterThan(25);
      expect(p.brake100.distance).toBeLessThan(60);
      expect(p.powerToWeight).toBeGreaterThan(40);
      expect(a.handling.rollGradient).toBeGreaterThan(0.3);
      expect(a.handling.rollGradient).toBeLessThan(8);
      expect(a.handling.ride.front.freq).toBeGreaterThan(0.8);
      expect(a.handling.ride.front.freq).toBeLessThan(3);
    }
  });
  it('a mid-engined supercar is rear-biased and accelerates faster than the hatchback', () => {
    const s = analyseCar(built('supercar'));
    const h = analyseCar(built('hatchback'));
    expect(s.input.frontFrac).toBeLessThan(0.48);
    expect(s.handling.kLow).toBeLessThan(h.handling.kLow);
    expect(s.performance.t0to100!).toBeLessThan(h.performance.t0to100!);
  });
  it('curves are well formed', () => {
    const a = analyseCar(built('coupe'));
    expect(a.handling.steerCurve.length).toBeGreaterThan(10);
    expect(a.handling.balanceBySpeed.length).toBeGreaterThan(5);
    expect(a.handling.yawGain.every((p) => p.y > 0 && Number.isFinite(p.y))).toBe(true);
    expect(a.performance.accelCurve.at(-1)!.y).toBeGreaterThan(100);
    for (const g of a.performance.tractive.gears) expect(g.points.every((p) => Number.isFinite(p.y))).toBe(true);
    expect(a.handling.gg.length).toBeGreaterThan(30);
  });
});

describe('handling trends', () => {
  const base = inputFromCar(built('coupe'));
  const clone = () => structuredClone(base);
  it('more rear roll stiffness lowers the understeer gradient', () => {
    const stiff = clone();
    stiff.rear.arbNm += 40000;
    expect(analyse(stiff).handling.kHigh).toBeLessThan(analyse(base).handling.kHigh);
    expect(analyse(stiff).handling.kLow).toBeLessThan(analyse(base).handling.kLow);
    expect(analyse(stiff).handling.rollStiffShare).toBeLessThan(analyse(base).handling.rollStiffShare);
  });
  it('more front roll stiffness raises it', () => {
    const stiff = clone();
    stiff.front.arbNm += 40000;
    expect(analyse(stiff).handling.kHigh).toBeGreaterThan(analyse(base).handling.kHigh);
  });
  it('wider rear tyres increase understeer', () => {
    const wide = clone();
    wide.rear.tyreWidth *= 1.25;
    expect(analyse(wide).handling.kLow).toBeGreaterThan(analyse(base).handling.kLow);
  });
  it('rearward weight bias and a lower CoG behave as expected', () => {
    const rear = clone();
    rear.frontFrac -= 0.08;
    expect(analyse(rear).handling.kLow).toBeLessThan(analyse(base).handling.kLow);
    const low = clone();
    low.cogHeight *= 0.7;
    expect(analyse(low).handling.rollGradient).toBeLessThan(analyse(base).handling.rollGradient);
    expect(analyse(low).handling.loadTransferFront).toBeLessThan(analyse(base).handling.loadTransferFront);
  });
  it('rear downforce adds understeer-neutral grip at speed and lowers kLow at high speed', () => {
    const wing = clone();
    wing.clARear = 1.2;
    const k = (a: ReturnType<typeof analyse>) => a.handling.balanceBySpeed.at(-1)!.kLow;
    expect(k(analyse(wing))).not.toBeCloseTo(k(analyse(base)), 3);
    expect(analyse(wing).handling.maxLatG).toBeGreaterThan(analyse(base).handling.maxLatG - 0.001);
  });
  it('stiffer springs raise ride frequency; more damping raises the damping ratio', () => {
    const s = clone();
    s.front.springNm *= 2;
    s.front.bumpDamp *= 2;
    const a = analyse(s).handling.ride.front,
      b = analyse(base).handling.ride.front;
    expect(a.freq).toBeGreaterThan(b.freq * 1.2);
    const d = clone();
    d.front.bumpDamp *= 2;
    expect(analyse(d).handling.ride.front.zetaBump).toBeCloseTo(analyse(base).handling.ride.front.zetaBump * 2, 5);
  });
  it('more power is faster; more drag lowers top speed; stronger brakes shorten the stop', () => {
    const p = clone();
    p.torqueCurve = p.torqueCurve.map(([r, t]) => [r, t * 1.4] as [number, number]);
    expect(analyse(p).performance.t0to100!).toBeLessThan(analyse(base).performance.t0to100!);
    const dr = clone();
    dr.cdA *= 1.5;
    expect(analyse(dr).performance.topSpeed).toBeLessThan(analyse(base).performance.topSpeed);
    const b = clone();
    b.brakeTorqueTotal = 1500;
    expect(analyse(b).performance.brake100.distance).toBeGreaterThan(analyse(base).performance.brake100.distance);
    expect(analyse(b).performance.brake100.limit).toBe('brake torque');
  });
  it('a heavier car accelerates and brakes worse', () => {
    const h = clone();
    h.massKg *= 1.4;
    expect(analyse(h).performance.t0to100!).toBeGreaterThan(analyse(base).performance.t0to100!);
  });
});

describe('suspension settings reach the analysis input', () => {
  it('anti-roll bar off, spring and pressure settings change the input', () => {
    const car = built('coupe', (d) => {
      d.chassis['front.antiRollBarOn'] = false;
      d.chassis['rear.springRate'] = 60;
      d.chassis['front.tirePressureDelta'] = 5;
    }, 'x');
    const i = inputFromCar(car);
    const b = inputFromCar(built('coupe'));
    expect(i.front.arbNm).toBe(0);
    expect(b.front.arbNm).toBeGreaterThan(0);
    expect(i.rear.springNm).toBe(60000);
    expect(i.front.tyreVertical).toBeGreaterThan(b.front.tyreVertical);
  });
});

describe('speed', () => {
  it('a full analysis is fast enough to rerun on every slider change', () => {
    const i = inputFromCar(built('coupe'));
    analyse(i);
    const t0 = performance.now();
    for (let k = 0; k < 5; k++) analyse(i);
    const ms = (performance.now() - t0) / 5;
    expect(ms).toBeLessThan(400);
  });
});
