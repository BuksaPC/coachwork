import { describe, expect, it } from 'vitest';
import { loadVehicle } from '../src/beamng';
import { buildCar, createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import { eraCostIndex, eraSafetyBonus, eraWarnings } from '../src/core/era';
import { ERA_TABLE } from '../src/core/era-table';
import { activeTrimId, addTrim, deleteTrim, overriddenSections, renameTrim, resetTrimSection, resolveTrim, trimList } from '../src/core/trims';
import { withValue } from '../src/ui/state/design-ops';
import { DesignStore } from '../src/ui/state/store';
import type { CarDesign } from '../src/core/design';

const fresh = () => new DesignStore(createDefaultDesign('coupe'));
const bias = (d: CarDesign) => d.chassis['brakes.bias'];

describe('trims', () => {
  it('loads an old design unchanged as a model with one implicit trim', () => {
    const d = createDefaultDesign('coupe');
    const back = normalizeDesign(JSON.parse(JSON.stringify(d)));
    expect(back.trims).toBeUndefined();
    expect(back.activeTrim).toBeUndefined();
    expect(trimList(back)).toEqual([{ id: 'base', name: 'Base' }]);
    expect(resolveTrim(back)).toBe(back);
    const s = new DesignStore(back);
    expect(s.design).toBe(back);
    s.update((x) => withValue(x, { kind: 'chassis' }, 'brakes.bias', 0.6));
    expect(s.raw.trims).toBeUndefined();
    expect(Object.keys(s.raw)).not.toContain('trims');
  });

  it('applies trim overrides to the active trim only and resets them', () => {
    const s = fresh();
    const base = bias(s.design);
    s.updateRaw((d) => addTrim(d, 'Sport'));
    expect(activeTrimId(s.raw)).toBe('sport');
    s.update((d) => withValue(d, { kind: 'chassis' }, 'brakes.bias', 0.55));
    s.update((d) => ({ ...d, meta: { ...d.meta, name: 'Shared' } }));
    expect(bias(s.design)).toBe(0.55);
    expect(bias(s.raw)).toBe(base); // the base trim is untouched
    expect(s.raw.meta.name).toBe('Shared'); // non-trim sections stay shared
    expect(s.raw.trims![0].overrides.chassis).toEqual({ 'brakes.bias': 0.55 });
    expect(overriddenSections(s.raw)).toEqual(['chassis']);
    s.updateRaw((d) => resetTrimSection(d, 'sport', 'chassis'));
    expect(bias(s.design)).toBe(base);
    expect(overriddenSections(s.raw)).toEqual([]);
    expect(resolveTrim(renameTrim(s.raw, 'sport', 'Track'), 'sport').activeTrim).toBe('sport');
  });

  it('removes a deleted trim and all its data', () => {
    const s = fresh();
    s.updateRaw((d) => addTrim(d, 'Sport'));
    s.update((d) => withValue(d, { kind: 'chassis' }, 'brakes.bias', 0.5123));
    s.update((d) => ({ ...d, fixtures: [{ id: 'zz9', type: 'mirror', values: {}, anchor: { u: 0.4, v: 0.5 }, offset: 0, rotation: 0, scale: [1, 1, 1], mirror: true }] }));
    expect(JSON.stringify(s.raw)).toContain('0.5123');
    s.updateRaw((d) => deleteTrim(d, 'sport'));
    expect(s.raw.trims).toBeUndefined();
    expect(activeTrimId(s.raw)).toBe('base');
    expect(JSON.stringify(s.raw)).not.toContain('0.5123');
    expect(JSON.stringify(s.raw)).not.toContain('zz9');
    expect(s.design.fixtures).toEqual([]);
  });

  it('undoes across trim switches', () => {
    const s = fresh();
    const base = bias(s.design);
    s.updateRaw((d) => addTrim(d, 'Sport')); // active sport
    s.endCoalesce();
    s.update((d) => withValue(d, { kind: 'chassis' }, 'brakes.bias', 0.5));
    s.endCoalesce();
    s.updateRaw((d) => ({ ...d, activeTrim: undefined })); // switch to base
    expect(bias(s.design)).toBe(base);
    s.undo(); // back to sport
    expect(activeTrimId(s.raw)).toBe('sport');
    expect(bias(s.design)).toBe(0.5);
    s.undo(); // edit undone
    expect(bias(s.design)).toBe(base);
    expect(s.raw.trims![0].overrides.chassis).toBeUndefined();
    s.undo(); // trim creation undone
    expect(s.raw.trims).toBeUndefined();
    s.redo();
    expect(trimList(s.raw)).toHaveLength(2);
  });

  it('exports one .pc per trim and each loads', () => {
    let d = createDefaultDesign('coupe');
    const alt = { id: 'alt', name: 'Alt tune', values: { ...d.engines[0].values, 'fuel.mixture': 1.05 } };
    d = addTrim(d, 'Sport');
    d = { ...d, trims: [{ ...d.trims![0], overrides: { engines: [...d.engines, alt], activeEngine: 'alt', chassis: { 'brakes.bias': 0.55 } } }] };
    d = addTrim(d, 'Luxury');
    const car = buildCar(d);
    const files = car.vehicle.files;
    const pcs = Object.keys(files).filter((f) => f.endsWith('.pc'));
    expect(pcs).toEqual(expect.arrayContaining(['default.pc', 'trim_sport.pc', 'trim_luxury.pc']));
    expect(JSON.parse(files['trim_sport.pc']).vars).toMatchObject({ $brakebias: 0.55 });
    expect(JSON.parse(files['trim_luxury.pc']).vars).toEqual({});
    expect(JSON.parse(files['info_trim_sport.json']).Configuration).toBe('Sport');
    const vid = car.design.meta.vehicleId;
    for (const pc of ['default.pc', 'trim_sport.pc', 'trim_luxury.pc']) {
      const lv = loadVehicle(files, pc);
      expect(lv.errors, pc).toEqual([]);
      expect(lv.activeParts, pc).toContain(JSON.parse(files[pc]).parts[`${vid}_engine`]);
    }
    expect(JSON.parse(files['trim_sport.pc']).parts[`${vid}_engine`]).not.toBe(JSON.parse(files['default.pc']).parts[`${vid}_engine`]);
    expect(JSON.parse(files['trim_luxury.pc']).parts[`${vid}_engine`]).toBe(JSON.parse(files['default.pc']).parts[`${vid}_engine`]);
  });

  it('writes no trim configs for a design without trims', () => {
    const files = buildCar(createDefaultDesign('coupe')).vehicle.files;
    expect(Object.keys(files).filter((f) => f.includes('trim_'))).toEqual([]);
  });
});

describe('trim variables', () => {
  it('writes the variables a Sport trim changes, equal to a standalone build with those values', () => {
    let d = createDefaultDesign('coupe');
    const sportOv = { chassis: { 'front.springRate': Number(d.chassis['front.springRate']) * 1.5, 'rear.springRate': Number(d.chassis['rear.springRate']) * 1.5 }, drivetrain: { 'gearbox.finalDrive': Number(d.drivetrain['gearbox.finalDrive']) * 1.15 } };
    d = addTrim(d, 'Sport');
    d = { ...d, trims: [{ ...d.trims![0], overrides: sportOv }] };
    const car = buildCar(d);
    const vars = JSON.parse(car.vehicle.files['trim_sport.pc']).vars as Record<string, number>;
    expect(vars['$spring_F']).toBeGreaterThan(0);
    expect(vars['$finaldrive']).toBeCloseTo(Number(d.drivetrain['gearbox.finalDrive']) * 1.15, 2);
    const alone = buildCar({ ...resolveTrim(d, 'sport'), trims: undefined, activeTrim: undefined });
    const want = loadVehicle(alone.vehicle.files, 'default.pc').variables;
    const baseVars = loadVehicle(car.vehicle.files, 'default.pc').variables;
    for (const [k, v] of Object.entries(vars)) expect(v, k).toBeCloseTo(want[k], 8);
    for (const k of Object.keys(want)) if (!(k in vars)) expect(want[k], k).toBeCloseTo(baseVars[k], 8);
    const lv = loadVehicle(car.vehicle.files, 'trim_sport.pc');
    expect(lv.errors).toEqual([]);
    expect(lv.variables['$spring_F']).toBeCloseTo(want['$spring_F'], 8);
  });
});

describe('era realism', () => {
  const d0 = createDefaultDesign('coupe');
  const mk = (year: number, on: boolean, patch: (d: CarDesign) => CarDesign = (x) => x): CarDesign => {
    const d = patch({ ...d0, meta: { ...d0.meta, year, ...(on ? { eraRealism: true } : {}) } });
    return d;
  };
  const dct = (d: CarDesign) => ({ ...d, drivetrain: { ...d.drivetrain, 'gearbox.type': 'dct' } });

  it('is silent when off, however early the year', () => {
    expect(eraWarnings(mk(1950, false, dct))).toEqual([]);
    expect(eraSafetyBonus(mk(1950, false))).toBe(0);
    expect(eraCostIndex(mk(1950, false))).toBe(1);
  });

  it('warns for technology newer than the year, and only then', () => {
    expect(eraWarnings(mk(1998, true, dct)).join()).toMatch(/dual-clutch/);
    expect(eraWarnings(mk(2003, true, dct))).toEqual([]);
    const cc = (d: CarDesign) => ({ ...d, chassis: { ...d.chassis, 'brakes.rotor': 'carbon_ceramic' } });
    expect(eraWarnings(mk(2000, true, cc)).join()).toMatch(/Carbon-ceramic/);
    expect(eraWarnings(mk(2001, true, cc)).join()).not.toMatch(/Carbon-ceramic/);
    const led = (d: CarDesign) => ({ ...d, fixtures: [{ id: 'h', type: 'headlight', values: { style: 'led_strip' }, anchor: { u: 0.1, v: 0.3 }, offset: 0, rotation: 0, scale: [1, 1, 1] as [number, number, number], mirror: true }] });
    expect(eraWarnings(mk(2000, true, led)).join()).toMatch(/LED/);
    expect(eraWarnings(mk(2005, true, led))).toEqual([]);
    const ice = (d: CarDesign) => ({ ...d, engines: d.engines.map((e) => ({ ...e, values: { ...e.values, 'ind.aspiration': 'turbo', 'fuel.system': 'direct', 'top.vvt': 'both' } })) });
    const w = eraWarnings(mk(1960, true, ice)).join();
    expect(w).toMatch(/turbocharger/);
    expect(w).toMatch(/direct injection/);
    expect(w).toMatch(/valve timing/);
    expect(eraWarnings(mk(2020, true, (x) => dct(ice(x))))).toEqual([]);
    const ev = (d: CarDesign) => ({ ...d, engines: d.engines.map((e) => ({ ...e, values: { ...e.values, type: 'electric' } })) });
    expect(eraWarnings(mk(1985, true, ev)).join()).toMatch(/electric/);
  });

  it('reaches the build warnings and keeps a modern design clean', () => {
    const car = buildCar(mk(1990, true, dct), { quality: 'preview' });
    expect(car.warnings.some((x) => x.startsWith('Era:') && /dual-clutch/.test(x))).toBe(true);
    const clean = buildCar(mk(2026, true), { quality: 'preview' });
    expect(clean.warnings.filter((x) => x.startsWith('Era:'))).toEqual([]);
  });

  it('nudges safety and cost with the year', () => {
    expect(eraSafetyBonus(mk(1960, true))).toBeGreaterThan(eraSafetyBonus(mk(1995, true)));
    expect(eraSafetyBonus(mk(2015, true))).toBe(0);
    expect(eraCostIndex(mk(1970, true))).toBeLessThan(eraCostIndex(mk(2000, true)));
    expect(eraCostIndex(mk(2026, true))).toBe(1);
  });

  it('keeps every table entry sourced and dated', () => {
    for (const e of ERA_TABLE) {
      expect(e.source.length, e.id).toBeGreaterThan(5);
      expect(e.since, e.id).toBeGreaterThan(1900);
    }
    expect(new Set(ERA_TABLE.map((e) => e.id)).size).toBe(ERA_TABLE.length);
  });
});
