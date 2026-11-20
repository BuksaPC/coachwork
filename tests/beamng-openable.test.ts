import { describe, expect, it } from 'vitest';
import { buildCar, createDefaultDesign } from '../src/core/pipeline';
import { buildVehicle, dropTest, lintVehicle, loadVehicle, settleTest } from '../src/beamng';
import { FIXTURE_TYPES } from '../src/parts';
import { defaultsOf } from '../src/core/params';
import { couplerName } from '../src/beamng/latches';
import { mockInput } from './beamng-fixtures';

const partJson = (files: Record<string, string>, name: string) => {
  for (const [path, text] of Object.entries(files)) {
    if (!path.endsWith('.jbeam')) continue;
    const o = JSON.parse(text);
    if (o[name]) return o[name] as Record<string, unknown>;
  }
  throw new Error(`no part ${name}`);
};

describe('latches: couplers, controllers and triggers', () => {
  const v = buildVehicle(mockInput());
  const lv = loadVehicle(v.files, 'default.pc');

  it('hinged panels get coupler node pairs, a named controller and a trigger quad', () => {
    for (const id of ['hood', 'trunk', 'door_FL', 'door_FR']) {
      const part = partJson(v.files, `cw_mock_${id}`);
      const name = couplerName(id);
      const ctl = (part.controller as unknown[][]).find((r) => r[0] === 'advancedCouplerControl')![1] as Record<string, unknown>;
      expect(ctl.name).toBe(name);
      expect((ctl.couplerNodes as string[][]).length).toBeGreaterThanOrEqual(2);
      const own = [...lv.nodes.values()].filter((n) => n.part === `cw_mock_${id}`);
      const tags = new Map<string, number>();
      for (const n of own) {
        const t = (part.nodes as unknown[]).find((r) => Array.isArray(r) && r[0] === n.id) as unknown[] | undefined;
        const props = t && (t[t.length - 1] as Record<string, unknown>);
        if (props && typeof props.couplerTag === 'string') {
          tags.set(props.couplerTag, (tags.get(props.couplerTag) ?? 0) + 1);
          expect(props.couplerStrength).toBeGreaterThan(0);
          expect(props.couplerRadius).toBeGreaterThan(0);
          expect(props.couplerLock).toBe(true);
        }
      }
      expect(tags.size).toBeGreaterThanOrEqual(2);
      for (const c of tags.values()) expect(c).toBe(2);
      const trig = (part.triggers as unknown[]).filter((r) => Array.isArray(r) && r.length === 4 && !String(r[0]).endsWith(':')) as string[][];
      expect(trig).toHaveLength(1);
      for (const n of trig[0]) expect(lv.nodes.has(n)).toBe(true);
      const link = (part.triggerEventLinks as unknown[][])[1];
      expect(link[2]).toBe(name);
    }
  });

  it('bolt-on panels (bumpers, fender, roof) get nothing', () => {
    for (const id of ['bumper_F', 'bumper_R', 'fender_FL', 'roof']) {
      const part = partJson(v.files, `cw_mock_${id}`);
      expect(part.controller).toBeUndefined();
      expect(part.triggers).toBeUndefined();
      expect(JSON.stringify(part.nodes)).not.toContain('couplerTag');
    }
  });

  it('removed panels get no coupler, controller or trigger', () => {
    const input = mockInput();
    input.design.body.removedPanels = ['hood', 'door_FL'];
    const out = buildVehicle(input);
    const text = Object.values(out.files).join('\n');
    expect(text).not.toContain('hoodCoupler');
    expect(text).not.toContain('doorFLCoupler');
    expect(text).not.toContain('hood_latch');
    expect(text).toContain('trunkCoupler');
    expect(lintVehicle(out).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('every coupler pair holds the panel as a strong breakable beam in the simulator', () => {
    const cb = lv.beams.filter((b) => b.coupler);
    expect(cb.length).toBeGreaterThanOrEqual(8);
    for (const b of cb) {
      expect(b.strength).toBeLessThan(1e30);
      expect(b.breakGroups[0]).toMatch(/_latch$/);
    }
    expect(settleTest(v, 2).stable).toBe(true);
    const p = dropTest(v, 0.5);
    expect(p.brokenBeams).toBe(0);
  });

  it('lint is clean and unmatched coupler tags are reported', () => {
    expect(lintVehicle(v).filter((i) => i.level === 'error')).toEqual([]);
    const files = { ...v.files };
    const k = 'cw_mock_panels.jbeam';
    files[k] = files[k].replace('"couplerTag":"hood_latch0"', '"couplerTag":"hood_orphan"');
    expect(loadVehicle(files, 'default.pc').errors.some((e) => e.message.includes('couplerTag'))).toBe(true);
  });

  it('each hinge kind keeps latches on the far edge', () => {
    for (const hinge of ['front', 'rear', 'top', 'gullwing', 'scissor'] as const) {
      const input = mockInput();
      input.body.panels = input.body.panels.map((p) => (p.id === 'door_FL' ? { ...p, hinge, hingeAxis: undefined } : p));
      const out = buildVehicle(input);
      const l = loadVehicle(out.files, 'default.pc');
      expect(settleTest(out, 1.5).stable, hinge).toBe(true);
      const cb = l.beams.filter((b) => b.coupler && b.part === 'cw_mock_door_FL');
      expect(cb.length, hinge).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('active rear wing', () => {
  const wing = (active: string) => {
    const d = createDefaultDesign('coupe');
    d.fixtures = [
      {
        id: 'wing1',
        type: 'spoiler',
        values: { ...defaultsOf(FIXTURE_TYPES.find((t) => t.id === 'spoiler')!.paramDefs), style: 'pedestal', active },
        anchor: { u: 0.93, v: 0.5 },
        offset: 0,
        rotation: 0,
        scale: [1, 1, 1],
        mirror: false
      }
    ];
    return buildCar(d);
  };
  it('is off by default and adds no hydros or variables', () => {
    const car = wing('none');
    const lv = loadVehicle(car.vehicle.files, 'default.pc');
    expect(lv.beams.some((b) => b.section === 'hydros' && b.name?.startsWith('wing_'))).toBe(false);
    expect(lv.variables).not.toHaveProperty('$wingtravel_wing1');
  });
  it.each([
    ['speed-raise', 'wheelspeed'],
    ['airbrake', 'brake']
  ])('%s: hydros on the wing mounts with electrics input and a tuning variable', (mode, src) => {
    const car = wing(mode);
    const errs = car.vehicle.issues.filter((i) => i.level === 'error');
    expect(errs).toEqual([]);
    const lv = loadVehicle(car.vehicle.files, 'default.pc');
    expect(lv.errors).toEqual([]);
    const h = lv.beams.filter((b) => b.section === 'hydros' && b.name === 'wing_wing1');
    expect(h.length).toBeGreaterThanOrEqual(1);
    for (const b of h) {
      expect(b.factor).toBeGreaterThan(0);
      expect(b.breakGroups[0]).toMatch(/fx_spoilers.*_mount$/);
    }
    expect(JSON.stringify(partJson(car.vehicle.files, `${car.design.meta.vehicleId}_fx_spoilers`).hydros)).toContain(`"inputSource":"${src}"`);
    expect(lv.variables['$wingtravel_wing1']).toBe(1);
    expect(settleTest(car.vehicle, 2).stable).toBe(true);
    expect(dropTest(car.vehicle, 0.5).brokenBeams).toBe(0);
  });
});
