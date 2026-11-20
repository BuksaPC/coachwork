import { describe, expect, it } from 'vitest';
import { buildCar, createDefaultDesign } from '../src/core/pipeline';
import { modFiles } from '../src/export';
import { loadVehicle } from '../src/beamng';

type Row = Record<string, unknown>;
function propRows(car: ReturnType<typeof buildCar>): Row[] {
  const body = JSON.parse(car.vehicle.files[`${car.design.meta.vehicleId}_body.jbeam`]) as Record<string, Record<string, unknown[]>>;
  const out: Row[] = [];
  for (const part of Object.values(body)) {
    const t = part.props;
    if (!t) continue;
    const head = (t[0] as string[]).map((h) => h.replace(/:$/, ''));
    for (const r of t.slice(1) as unknown[][]) out.push(Object.fromEntries(head.map((h, i) => [h, r[i]])));
  }
  return out;
}

describe('animated props', () => {
  const car = buildCar(createDefaultDesign());
  const rows = propRows(car);
  const daeOf = (c: typeof car) => modFiles(c)[`vehicles/${c.design.meta.vehicleId}/${c.design.meta.vehicleId}.dae`] as string;

  it('writes steering and gauge props with vanilla funcs', () => {
    const funcs = rows.map((r) => r.func);
    expect(funcs).toContain('steering');
    for (const f of ['wheelspeed', 'rpm', 'fuel', 'watertemp']) expect(funcs).toContain(f);
    const st = rows.find((r) => r.func === 'steering')!;
    expect(st.min).toBeLessThan(0);
    expect(st.max).toBe(-(st.min as number));
    expect(st.rotation).toEqual({ x: 0, y: 0, z: 1 });
    const sp = rows.find((r) => r.func === 'wheelspeed')!;
    // full needle travel is reached at a dial maximum above the car's top speed (m/s -> degrees)
    expect((sp.max as number) / Math.abs(sp.multiplier as number)).toBeGreaterThan(30);
  });

  it('prop meshes exist in the Collada export, centred on their pivot, and use real body nodes', () => {
    const dae = daeOf(car);
    const lv = loadVehicle(car.vehicle.files, 'default.pc');
    for (const r of rows) {
      expect(dae).toContain(`<geometry id="${String(r.mesh)}-mesh"`);
      for (const k of ['idRef', 'idX', 'idY']) expect(lv.nodes.has(String(r[k])), `${k} ${String(r[k])}`).toBe(true);
    }
    const m = car.meshes.find((x) => x.prop?.func === 'tacho')!;
    expect(m.prop!.origin[1]).not.toBe(0);
  });

  it('steering wheel is no longer a static flexbody', () => {
    const wheel = rows.filter((r) => r.func === 'steering').map((r) => String(r.mesh));
    expect(wheel.length).toBeGreaterThan(0);
    for (const n of wheel) expect(car.vehicle.flexbodies[n]).toBeUndefined();
    expect(Object.keys(car.vehicle.flexbodies).some((n) => n.startsWith('steering_wheel') || n.startsWith('gauge_needle'))).toBe(false);
    expect(car.vehicle.issues.filter((i) => i.level === 'error')).toEqual([]);
  });

  it('localizes prop meshes to their pivot in the export', () => {
    const dae = daeOf(car);
    const name = String(rows.find((r) => r.func === 'steering')!.mesh);
    const m = new RegExp(`<geometry id="${name}-mesh"[\\s\\S]*?<float_array[^>]*>([^<]*)</float_array>`).exec(dae)!;
    const v = m[1].trim().split(/\s+/).map(Number);
    const c = [0, 0, 0];
    for (let i = 0; i < v.length; i += 3) for (let k = 0; k < 3; k++) c[k] += v[i + k] / (v.length / 3) / 100000;
    expect(Math.hypot(...c)).toBeLessThan(0.2); // wheel rim surrounds the hub (world position would be ~1 m away)
  });

  it('gauges none / digital write no needles', () => {
    const d = createDefaultDesign();
    d.interior = { ...d.interior, 'dash.gauges': 'none' };
    const c = buildCar(d, { quality: 'preview' });
    expect(propRows(c).length).toBeGreaterThan(0);
    expect(propRows(c).every((r) => r.func === 'steering')).toBe(true);
  });
});

import { BODY_TYPES } from '../src/body';
describe('props on every body type', () => {
  it.each(BODY_TYPES.map((b) => b.id))('%s anchors the steering wheel and needles', (t) => {
    const car = buildCar(createDefaultDesign(t));
    expect(car.vehicle.issues.filter((i) => i.where.startsWith('props'))).toEqual([]);
    expect(propRows(car).some((r) => r.func === 'steering')).toBe(true);
  });
});
