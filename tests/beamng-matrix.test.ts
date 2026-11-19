import { describe, expect, it } from 'vitest';
import { buildCar, createDefaultDesign } from '../src/core/pipeline';
import { DRIVE_TYPES, GEARBOX_TYPES, SUSPENSION_TYPES, buildVehicle, driveTest, loadVehicle, settleTest } from '../src/beamng';
import { mockInput } from './beamng-fixtures';

/** Every suspension type × drive type × gearbox type: lint clean and stable in the 2000 Hz settle test. */
describe.each(SUSPENSION_TYPES.map((s) => [s]))('suspension %s', (susp) => {
  it.each(DRIVE_TYPES.flatMap((d) => GEARBOX_TYPES.map((g) => [d, g])))('%s %s', (drive, gearbox) => {
    const v = buildVehicle(mockInput({ chassis: { 'front.suspension': susp, 'rear.suspension': susp }, drivetrain: { drive, 'gearbox.type': gearbox } }));
    expect(v.issues.filter((i) => i.level === 'error').map((i) => `${i.where}: ${i.message}`)).toEqual([]);
    const lv = loadVehicle(v.files, 'default.pc');
    const driven = lv.devices.filter((d) => d.type === 'shaft' && 'connectedWheel' in d.props).map((d) => String(d.props.connectedWheel)).sort();
    expect(driven).toEqual(drive === 'FWD' ? ['FL', 'FR'] : drive === 'RWD' ? ['RL', 'RR'] : ['FL', 'FR', 'RL', 'RR']);
    const s = settleTest(v, 1.5);
    expect(s.stable, JSON.stringify(s)).toBe(true);
  });
  it('mixed with a different rear axle and through the real pipeline', () => {
    const other = susp === 'multilink' ? 'torsion_beam' : 'multilink';
    const v = buildVehicle(mockInput({ chassis: { 'front.suspension': susp, 'rear.suspension': other } }));
    expect(v.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(settleTest(v, 1.5).stable).toBe(true);
    const d = createDefaultDesign();
    d.chassis = { ...d.chassis, 'front.suspension': susp, 'rear.suspension': susp };
    const car = buildCar(d);
    expect(car.vehicle.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(settleTest(car.vehicle, 1.5).stable).toBe(true);
  });
  it.each(DRIVE_TYPES.map((d) => [d]))('drives forward with %s', (drive) => {
    const v = buildVehicle(mockInput({ chassis: { 'front.suspension': susp, 'rear.suspension': susp }, drivetrain: { drive } }));
    const r = driveTest(v, 2.5, 450);
    expect(r.displacement[1], JSON.stringify(r.wheels)).toBeLessThan(-1.5);
    // solid axles tramp a little under constant per-wheel torque (no diff in the test sim): judge drift relative to distance
    expect(Math.abs(r.displacement[0])).toBeLessThan(0.15 * Math.abs(r.displacement[1]));
    expect(r.upright).toBeGreaterThan(0.97);
    expect(r.brokenBeams).toBe(0);
  });
});

describe('engine orientation and AWD splits', () => {
  it.each([['longitudinal'], ['transverse']])('%s engine builds and settles', (o) => {
    const v = buildVehicle(mockInput({ drivetrain: { 'engine.orientation': o, drive: 'AWD', 'diff.centre.type': 'lsd', 'awd.rearSplit': 0.3 } }));
    expect(v.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(settleTest(v, 1.5).stable).toBe(true);
  });
  it.each([['open'], ['lsd'], ['viscous'], ['locked']])('%s differentials everywhere', (t) => {
    const v = buildVehicle(mockInput({ drivetrain: { drive: 'AWD', 'diff.front.type': t, 'diff.rear.type': t, 'diff.centre.type': t, 'gearbox.gears': 10 } }));
    expect(v.issues.filter((i) => i.level === 'error')).toEqual([]);
  });
});
