import { describe, expect, it } from 'vitest';
import { buildVehicle, dropTest, driveTest, lintVehicle, loadVehicle, settleTest } from '../src/beamng';
import { simulateLoaded } from '../src/beamng/sim';
import type { BeamNGVehicle } from '../src/core/contracts';
import { mockInput } from './beamng-fixtures';

const errors = (v: BeamNGVehicle) => [...v.issues, ...lintVehicle(v)].filter((i) => i.level === 'error').map((i) => `${i.where}: ${i.message}`);
const build = (chassis: Record<string, unknown> = {}, drivetrain: Record<string, unknown> = {}) => buildVehicle(mockInput({ chassis: chassis as never, drivetrain: drivetrain as never }));

describe('tyre tuning variables', () => {
  const v = build();
  const lv = loadVehicle(v.files, 'eng_1.pc');
  it('exposes grip, softness, stiffness, load sensitivity and track offset per axle', () => {
    for (const A of ['F', 'R'])
      for (const n of ['tiregrip', 'tiresoftness', 'tirestiffness', 'tireloadsens', 'tirenoload', 'tirefullload', 'trackoffset']) expect(Object.keys(lv.variables)).toContain(`$${n}_${A}`);
  });
  it('defaults reproduce the previous wheel values', () => {
    const w = lv.wheels.find((x) => x.name === 'FL')!;
    expect(Number(w.props.frictionCoef)).toBeCloseTo(lv.variables.$tiregrip_F, 6);
    expect(Number(w.props.slidingFrictionCoef)).toBeCloseTo(lv.variables.$tiregrip_F * 0.97, 6);
    expect(Number(w.props.softnessCoef)).toBeCloseTo(0.6, 6);
    expect(Number(w.props.noLoadCoef)).toBeCloseTo(1.6, 6);
    expect(Number(w.props.fullLoadCoef)).toBeCloseTo(0.5, 6);
    expect(Number(w.props.loadSensitivitySlope)).toBeCloseTo(0.000161, 8);
    expect(Number(w.props.wheelTreadBeamSpring)).toBe(41000);
    expect(lv.variables.$trackoffset_F).toBe(0);
  });
  it('trackoffset moves the hub nodes outward and keeps the car stable', () => {
    const base = loadVehicle(v.files, 'eng_1.pc');
    const pc = JSON.parse(v.files['eng_1.pc']);
    pc.vars = { ...pc.vars, $trackoffset_F: 0.04, $tirestiffness_R: 1.3 };
    const files = { ...v.files, 'eng_1.pc': JSON.stringify(pc) };
    const moved = loadVehicle(files, 'eng_1.pc');
    for (const id of ['fw1ll', 'fw1l']) {
      expect(Math.abs(moved.nodes.get(id)!.pos[0]) - Math.abs(base.nodes.get(id)!.pos[0])).toBeCloseTo(0.04, 5);
    }
    expect(Math.abs(moved.nodes.get('rw1ll')!.pos[0])).toBeCloseTo(Math.abs(base.nodes.get('rw1ll')!.pos[0]), 6);
    const r = simulateLoaded(moved, { seconds: 2 });
    expect(r.nan).toBe(false);
    expect(r.brokenBeams).toBe(0);
  });
});

describe('MacPherson strut with rails and slidenodes', () => {
  const v = build({ 'front.suspension': 'macpherson', 'rear.suspension': 'macpherson' });
  it('writes a rail and a slidenode per strut and lints clean', () => {
    expect(errors(v)).toEqual([]);
    const lv = loadVehicle(v.files, 'eng_1.pc');
    expect(Object.keys(lv.rails).sort()).toEqual(['strutrail_FL', 'strutrail_FR', 'strutrail_RL', 'strutrail_RR']);
    expect(lv.slidenodes.length).toBe(4);
    for (const r of Object.values(lv.rails)) expect(r.links.length).toBe(2);
  });
  it('lint flags a slidenode on an unknown rail', () => {
    const f = { ...v.files };
    const k = Object.keys(f).find((n) => n.endsWith('.jbeam') && f[n].includes('slidenodes'))!;
    const j = JSON.parse(f[k]);
    const part = Object.values(j).find((p) => (p as Record<string, unknown>).slidenodes) as Record<string, unknown[]>;
    (part.slidenodes as unknown[][])[1][1] = 'nope';
    f[k] = JSON.stringify(j);
    expect(lintVehicle({ ...v, files: f }).some((i) => i.level === 'error' && /unknown rail/.test(i.message))).toBe(true);
  });
  it('settles, drives and survives a drop, and the strut nodes stay on their rails', () => {
    const s = settleTest(v, 2);
    expect(s.stable, JSON.stringify(s)).toBe(true);
    expect(s.brokenBeams).toBe(0);
    expect(driveTest(v, 3, 450).displacement[1]).toBeLessThan(-2);
    expect(dropTest(v, 0.5).brokenBeams).toBe(0);
    const lv = loadVehicle(v.files, 'eng_1.pc');
    const r = simulateLoaded(lv, { seconds: 1.5, drop: 0.3 });
    for (const sn of lv.slidenodes) {
      const [a, b] = lv.rails[sn.rail].links.map((id) => r.finalPositions!.get(id)!);
      const p = r.finalPositions!.get(sn.node)!;
      const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2)));
      const d = Math.hypot(p[0] - (a[0] + t * ab[0]), p[1] - (a[1] + t * ab[1]), p[2] - (a[2] + t * ab[2]));
      expect(d, sn.node).toBeLessThan(0.003);
    }
  });
});

describe('rangeBox transfer case', () => {
  it('is absent by default', () => {
    const lv = loadVehicle(build({}, { drive: 'AWD' }).files, 'eng_1.pc');
    expect(lv.devices.some((d) => d.type === 'rangeBox')).toBe(false);
  });
  it('sits between gearbox and transfer case on AWD', () => {
    const v = build({}, { drive: 'AWD', 'transfer.lowRange': true, 'transfer.lowRatio': 3.2 });
    expect(errors(v)).toEqual([]);
    const lv = loadVehicle(v.files, 'eng_1.pc');
    const rb = lv.devices.find((d) => d.type === 'rangeBox')!;
    expect(rb.input).toBe('gearbox');
    expect(lv.devices.find((d) => d.name === 'transfercase')!.input).toBe(rb.name);
    expect(lv.variables.$rangebox_low).toBeCloseTo(3.2, 3);
    expect(settleTest(v, 2).stable).toBe(true);
    expect(driveTest(v, 3, 450).displacement[1]).toBeLessThan(-2);
  });
  it('works on a solid-axle RWD car, and is ignored on a plain RWD car', () => {
    const solid = build({ 'rear.suspension': 'solid_axle_leaf' }, { 'transfer.lowRange': true });
    expect(errors(solid)).toEqual([]);
    const lv = loadVehicle(solid.files, 'eng_1.pc');
    expect(lv.devices.some((d) => d.type === 'rangeBox')).toBe(true);
    expect(lv.devices.find((d) => d.name === 'driveshaft_R' || d.name === 'differential_R')!.input).toBe('rangebox');
    expect(loadVehicle(build({}, { 'transfer.lowRange': true }).files, 'eng_1.pc').devices.some((d) => d.type === 'rangeBox')).toBe(false);
  });
});

describe('adaptive dampers', () => {
  it('adds a damper mode variable per axle only when enabled, defaulting to the comfort rates', () => {
    expect(Object.keys(loadVehicle(build().files, 'eng_1.pc').variables).some((n) => n.startsWith('$damp_mode'))).toBe(false);
    const v = build({ 'dampers.adaptive': true, 'dampers.sportScale': 2 });
    expect(errors(v)).toEqual([]);
    const lv = loadVehicle(v.files, 'eng_1.pc');
    expect(lv.variables.$damp_mode_F).toBe(0);
    const pc = JSON.parse(v.files['eng_1.pc']);
    pc.vars = { ...pc.vars, $damp_mode_F: 1 };
    const sport = loadVehicle({ ...v.files, 'eng_1.pc': JSON.stringify(pc) }, 'eng_1.pc');
    const f = (l: typeof lv) => l.beams.filter((b) => b.kind === 'BOUNDED' && b.k === 0 && b.limitK === 0 && b.c > 100).map((b) => b.c);
    expect(f(lv).length).toBeGreaterThan(0);
    expect(f(sport)[0]).toBeCloseTo(f(lv)[0] * 2, 3);
    expect(settleTest(v, 2).stable).toBe(true);
  });
});
