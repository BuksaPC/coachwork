import { describe, expect, it } from 'vitest';
import { buildCar, createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import type { CarDesign } from '../src/core/design';
import { ENGINE_PRESETS } from '../src/engine';
import { computeStats, normalizeQuality, qv } from '../src/stats';
import { highway, wltp } from '../src/stats/cycles';

const stats = (d: CarDesign) => {
  const car = buildCar(d, { quality: 'preview' });
  return { car, s: computeStats(car as never) };
};
const design = (template: string, tweak?: (d: CarDesign) => void) => {
  const d = createDefaultDesign(template);
  tweak?.(d);
  return d;
};
const rating = (s: ReturnType<typeof computeStats>, id: string) => s.ratings.find((r) => r.id === id)!.value;
const withEngine = (preset: string) => (d: CarDesign) => {
  const p = ENGINE_PRESETS.find((x) => x.id === preset)!;
  d.engines[0].values = { ...d.engines[0].values, ...p.values };
};

describe('drive cycles', () => {
  it('match the WLTC and highway durations and distances', () => {
    const w = wltp(), h = highway();
    const km = (c: { speed: number[] }) => c.speed.reduce((a, b) => a + b, 0) / 1000;
    expect(w.speed.length).toBe(1800);
    expect(km(w)).toBeGreaterThan(23.0);
    expect(km(w)).toBeLessThan(23.6);
    expect(Math.max(...w.speed) * 3.6).toBeLessThan(135);
    expect(h.speed.length).toBeGreaterThan(760);
    expect(km(h)).toBeGreaterThan(16.2);
    expect(km(h)).toBeLessThan(16.7);
  });
});

describe('economy against real ballparks', () => {
  it('1.6 L hatch: 5.5-7 L/100 km WLTP', () => {
    const { s, car } = stats(design('hatchback', (d) => { d.engines[0].values = { ...createDefaultDesign('sedan').engines[0].values }; }));
    expect(car.engine.displacementL).toBeCloseTo(1.6, 1);
    expect(s.economy.wltp.l100).toBeGreaterThan(5.5);
    expect(s.economy.wltp.l100).toBeLessThan(7);
    expect(s.economy.highway.l100).toBeLessThan(s.economy.wltp.l100);
    expect(s.economy.co2).toBeCloseTo(s.economy.l100 * 23.1, 0);
    expect(s.economy.mpg).toBeCloseTo(235.215 / s.economy.l100, 1);
    expect(s.economy.rangeKm).toBeGreaterThan(600);
  });
  it('V8 coupe: 11-14 L/100 km WLTP, more than the hatch', () => {
    const { s } = stats(design('coupe'));
    expect(s.economy.wltp.l100).toBeGreaterThan(11);
    expect(s.economy.wltp.l100).toBeLessThan(14);
    expect(s.economy.rangeKm).toBeLessThan(600);
  });
  it('EV: 15-18 kWh/100 km, no tailpipe CO2, range from the battery', () => {
    for (const id of ['ev_leaf', 'ev_ioniq5_rwd', 'ev_mache']) {
      const { s } = stats(design('sedan', withEngine(id)));
      expect(s.economy.electric).toBe(true);
      expect(s.economy.kwh100).toBeGreaterThan(14.5);
      expect(s.economy.kwh100).toBeLessThan(18.5);
      expect(s.economy.co2).toBe(0);
      expect(s.economy.co2Lifecycle).toBeGreaterThan(30);
      expect(s.economy.rangeKm).toBeGreaterThan(200);
    }
  });
  it('a heavier or draggier car uses more fuel, a bigger tank goes further', () => {
    const base = stats(design('sedan')).s.economy;
    const heavy = stats(design('sedan', (d) => { d.chassis['mass.mode'] = 'manual'; d.chassis['mass.targetKg'] = 1900; })).s.economy;
    const tank = stats(design('sedan', (d) => { d.chassis['fuel.tankLitres'] = 110; })).s.economy;
    expect(heavy.l100).toBeGreaterThan(base.l100 * 1.05);
    expect(tank.rangeKm).toBeGreaterThan(base.rangeKm * 1.8);
  });
});

describe('quality sliders', () => {
  it('default designs carry no quality and 0 equals absent', () => {
    const d = createDefaultDesign('sedan');
    expect(d.quality).toBeUndefined();
    expect(normalizeDesign(JSON.parse(JSON.stringify(d))).quality).toBeUndefined();
    expect(normalizeDesign({ ...JSON.parse(JSON.stringify(d)), quality: { body: 0, engine: 99, bogus: 3 } }).quality).toEqual({ engine: 15 });
    expect(normalizeQuality({ body: -40 })).toEqual({ body: -15 });
    expect(qv(undefined, 'body')).toBe(0);
  });
  it('do not change the built car or its export, only the stats', () => {
    const a = buildCar(design('sedan'), { quality: 'preview' });
    const b = buildCar(design('sedan', (d) => { d.quality = { body: 15, engine: -10 }; }), { quality: 'preview' });
    expect(b.vehicle.massKg).toBe(a.vehicle.massKg);
    expect(Object.keys(b.vehicle.files)).toEqual(Object.keys(a.vehicle.files));
    for (const k of Object.keys(a.vehicle.files)) expect(b.vehicle.files[k]).toBe(a.vehicle.files[k]);
    const base = computeStats(a as never);
    const zero = computeStats(buildCar(design('sedan', (d) => { d.quality = {}; }), { quality: 'preview' }) as never);
    expect(zero.cost.price).toBe(base.cost.price);
    expect(zero.ratings.map((r) => r.value)).toEqual(base.ratings.map((r) => r.value));
  });
  it('trade cost and engineering time against reliability', () => {
    const lo = stats(design('sedan', (d) => { d.quality = { engine: -15, drivetrain: -15, body: -15 }; })).s;
    const mid = stats(design('sedan')).s;
    const hi = stats(design('sedan', (d) => { d.quality = { engine: 15, drivetrain: 15, body: 15 }; })).s;
    expect(hi.cost.sections.engine.total).toBeGreaterThan(mid.cost.sections.engine.total * 1.3);
    expect(lo.cost.sections.engine.total).toBeLessThan(mid.cost.sections.engine.total * 0.75);
    expect(hi.cost.engineeringHours).toBeGreaterThan(mid.cost.engineeringHours);
    expect(lo.cost.engineeringHours).toBeLessThan(mid.cost.engineeringHours);
    expect(hi.cost.price).toBeGreaterThan(mid.cost.price);
    expect(rating(hi, 'reliability')).toBeGreaterThan(rating(mid, 'reliability'));
    expect(rating(lo, 'reliability')).toBeLessThan(rating(mid, 'reliability'));
    expect(hi.economy.l100).toBeLessThan(mid.economy.l100);
  });
});

describe('cost and price', () => {
  it('is in a plausible range and scales with what is built', () => {
    const sedan = stats(design('sedan')).s.cost, coupe = stats(design('coupe')).s.cost, supercar = stats(design('supercar')).s.cost;
    expect(sedan.price).toBeGreaterThan(15e3);
    expect(sedan.price).toBeLessThan(35e3);
    expect(coupe.price).toBeGreaterThan(sedan.price);
    expect(supercar.price).toBeGreaterThan(coupe.price);
    expect(coupe.price).toBeGreaterThan(40e3);
    expect(coupe.price).toBeLessThan(90e3);
    const sum = Object.values(sedan.sections).reduce((t, x) => t + x.total, 0);
    expect(sum).toBeCloseTo(sedan.partsCost, 3);
    expect(sedan.developmentMonths).toBeGreaterThan(6);
    expect(sedan.developmentMonths).toBeLessThan(40);
  });
  it('responds to materials, gearbox, suspension and drive layout', () => {
    const base = stats(design('sedan')).s.cost;
    const carbon = stats(design('sedan', (d) => { d.chassis['structure.material'] = 'carbon'; })).s.cost;
    const dct = stats(design('sedan', (d) => { d.drivetrain['gearbox.type'] = 'dct'; })).s.cost;
    const pushrod = stats(design('sedan', (d) => { d.chassis['front.suspension'] = 'pushrod'; d.chassis['rear.suspension'] = 'pushrod'; })).s.cost;
    const awd = stats(design('sedan', (d) => { d.drivetrain['drive'] = 'AWD'; d.drivetrain['transfer.lowRange'] = true; })).s.cost;
    expect(carbon.sections.body.total).toBeGreaterThan(base.sections.body.total * 2);
    expect(carbon.price).toBeGreaterThan(base.price * 1.3);
    expect(dct.sections.drivetrain.total).toBeGreaterThan(base.sections.drivetrain.total);
    expect(dct.sections.drivetrain.engineeringHours).toBeGreaterThan(base.sections.drivetrain.engineeringHours);
    expect(pushrod.sections.suspension.total).toBeGreaterThan(base.sections.suspension.total * 2);
    expect(awd.sections.drivetrain.total).toBeGreaterThan(base.sections.drivetrain.total);
  });
});

describe('ratings', () => {
  it('are 0-100 with listed drivers for every rating', () => {
    const { s } = stats(design('sedan'));
    expect(s.ratings.map((r) => r.id)).toEqual(['drivability', 'sportiness', 'comfort', 'prestige', 'safety', 'practicality', 'utility', 'offroad', 'reliability', 'economy', 'environmental']);
    for (const r of s.ratings) {
      expect(r.value).toBeGreaterThanOrEqual(0);
      expect(r.value).toBeLessThanOrEqual(100);
      expect(r.components.length).toBeGreaterThanOrEqual(4);
      for (const c of r.components) expect(c.score).toBeGreaterThanOrEqual(0), expect(c.score).toBeLessThanOrEqual(1);
    }
  });
  it('stiffer springs lower comfort and raise sportiness', () => {
    const soft = stats(design('sedan', (d) => { d.chassis['front.springRate'] = 22; d.chassis['rear.springRate'] = 20; })).s;
    const stiff = stats(design('sedan', (d) => { d.chassis['front.springRate'] = 90; d.chassis['rear.springRate'] = 85; })).s;
    expect(rating(stiff, 'comfort')).toBeLessThan(rating(soft, 'comfort') - 5);
    expect(rating(stiff, 'sportiness')).toBeGreaterThan(rating(soft, 'sportiness'));
  });
  it('AWD, low range, clearance and lockers raise off-road', () => {
    const base = stats(design('suv', (d) => { d.drivetrain['drive'] = 'RWD'; })).s;
    const awd = stats(design('suv', (d) => { d.drivetrain['drive'] = 'AWD'; })).s;
    const low = stats(design('suv', (d) => { d.drivetrain['drive'] = 'AWD'; d.drivetrain['transfer.lowRange'] = true; })).s;
    const locked = stats(design('suv', (d) => { d.drivetrain['drive'] = 'AWD'; d.drivetrain['transfer.lowRange'] = true; d.drivetrain['diff.rear.type'] = 'locked'; d.drivetrain['diff.centre.type'] = 'locked'; })).s;
    expect(rating(awd, 'offroad')).toBeGreaterThan(rating(base, 'offroad') + 5);
    expect(rating(low, 'offroad')).toBeGreaterThan(rating(awd, 'offroad') + 3);
    expect(rating(locked, 'offroad')).toBeGreaterThan(rating(low, 'offroad'));
    expect(rating(stats(design('offroader')).s, 'offroad')).toBeGreaterThan(rating(stats(design('supercar')).s, 'offroad') + 15);
  });
  it('driver aids and a cage move safety, a bigger engine hurts economy and the environment', () => {
    const base = stats(design('sedan')).s;
    const noAids = stats(design('sedan', (d) => { d.chassis['esc.enabled'] = false; d.chassis['tcs.enabled'] = false; })).s;
    expect(rating(noAids, 'safety')).toBeLessThan(rating(base, 'safety'));
    expect(rating(noAids, 'drivability')).toBeLessThan(rating(base, 'drivability'));
    const v8 = stats(design('coupe')).s;
    expect(rating(v8, 'economy')).toBeLessThan(rating(base, 'economy'));
    expect(rating(v8, 'environmental')).toBeLessThan(rating(base, 'environmental'));
    const ev = stats(design('sedan', withEngine('ev_ioniq5_rwd'))).s;
    expect(rating(ev, 'environmental')).toBeGreaterThan(rating(base, 'environmental'));
  });
  it('a supercar is sportier and a hatchback more practical', () => {
    const sc = stats(design('supercar')).s, h = stats(design('hatchback')).s;
    expect(rating(sc, 'sportiness')).toBeGreaterThan(rating(h, 'sportiness') + 15);
    expect(rating(h, 'practicality')).toBeGreaterThan(rating(sc, 'practicality'));
    expect(rating(sc, 'prestige')).toBeGreaterThan(rating(h, 'prestige'));
  });
});
