import { describe, expect, it } from 'vitest';
import { buildCar, createDefaultDesign, normalizeDesign } from '../src/core/pipeline';
import { inputFromCar, simulateDrivetrain, topSpeedOf, plainDriveline, powerAt, TRACKS, trackDescription, trackLength, buildTrack } from '../src/analysis';
import { fixtureAero, aeroOfFixtures } from '../src/analysis/aero';
import { axleDims, rollBehaviour, staticRollCentre, type KinematicInput } from '../src/suspension/kinematics';
import { drivenTyreRadius } from '../src/ui/components/drivetrain-ui';
import type { VehicleInput, AxleInput } from '../src/analysis/types';
import type { CarDesign } from '../src/core/design';

const axle = (r = 0.3): AxleInput => ({ springNm: 30000, arbNm: 0, track: 1.5, bumpDamp: 1500, reboundDamp: 2500, tyreRadius: r, tyreWidth: 0.2, grip: 50, loadSens: 0, unsprungKg: 40, rollCentre: 0.1, tyreVertical: 2e5 });
const vehicle = (o: Partial<VehicleInput> = {}): VehicleInput => ({
  massKg: 1000, frontFrac: 0.5, cogHeight: 0.5, wheelbase: 2.6, front: axle(), rear: axle(), steeringRatio: 14, cdA: 0.7, clAFront: 0, clARear: 0, airDensity: 1.2,
  rollingResistance: 0.012, drive: 'RWD', torqueCurve: [[0, 300], [8000, 300]], idleRpm: 900, redlineRpm: 7000, maxRpm: 7500, gearRatios: [12, 8, 6, 4.5, 3.6, 3], driveEfficiency: 0.92,
  shiftTime: 0.3, electric: false, launchRpm: 3000, brakeBias: 0.6, brakeTorqueTotal: 5000, abs: true, ...o
});

describe('bugfix regressions', () => {
  it('2/5/1: entered gear order is kept, inverted CVT is ordered, axle hybrid motor adds force and AWD', () => {
    const car = (tweak: (d: CarDesign) => void) => { const d = createDefaultDesign('coupe'); tweak(d); return buildCar(d, { quality: 'preview' }); };
    const unsorted = inputFromCar(car((d) => { d.drivetrain['gearbox.type'] = 'manual'; d.drivetrain['gearbox.gears'] = 2; d.drivetrain['gearbox.gear1'] = 0.8; d.drivetrain['gearbox.gear2'] = 3; }) as never);
    expect(unsorted.gearRatios[0]).toBeLessThan(unsorted.gearRatios[1]);
    const cvt = inputFromCar(car((d) => { d.drivetrain['gearbox.type'] = 'cvt'; d.drivetrain['gearbox.cvtLow'] = 1; d.drivetrain['gearbox.cvtHigh'] = 2; }) as never);
    expect(cvt.gearRatios[0]).toBeGreaterThan(cvt.gearRatios[7]);
    const withMotor = (placement: string) => car((d) => {
      d.drivetrain.drive = 'RWD';
      const e = d.engines.find((x) => x.id === d.activeEngine) ?? d.engines[0];
      Object.assign(e.values, { 'hybrid.kind': 'full', 'hybrid.placement': placement, 'hybrid.power': 150, 'hybrid.torque': 400 });
    });
    const front = inputFromCar(withMotor('front_axle') as never);
    expect(front.drive).toBe('AWD');
    expect(front.primaryDrive).toBe('RWD');
    expect(front.axleMotor?.axle).toBe('front');
    expect(front.axleMotor?.tyreRadius).toBe(front.front.tyreRadius);
    expect(front.axleMotor).toBeTruthy();
    expect(inputFromCar(withMotor('rear_axle') as never).drive).toBe('RWD');
    const plain = inputFromCar(car(() => {}) as never);
    expect(powerAt(front, front.driveline!, 0, 5).force).toBeGreaterThan(powerAt(plain, plain.driveline!, 0, 5).force);
  });

  it('3/10: fixture downforce follows placement and splitter/diffuser span', () => {
    const sp = (span: number) => fixtureAero({ type: 'splitter', values: { depth: 0.2, span } }, 1.8);
    expect(sp(0.4).clAFront).toBeLessThan(sp(2.2).clAFront * 0.3);
    expect(sp(0.4).dCdA).toBeLessThan(sp(2.2).dCdA);
    const df = (span: number) => fixtureAero({ type: 'diffuser', values: { length: 0.3, angle: 10, span } }, 1.8);
    expect(df(0.4).clARear).toBeLessThan(df(1.8).clARear);
    const wing = { type: 'spoiler', values: { style: 'pedestal', span: 1.3, chord: 0.24, angle: 8 } };
    const front = aeroOfFixtures([wing], 1.8, () => 0.05), rear = aeroOfFixtures([wing], 1.8, () => 0.95);
    expect(front.clAFront).toBeGreaterThan(front.clARear);
    expect(rear.clARear).toBeGreaterThan(rear.clAFront);
    expect(front.clAFront + front.clARear).toBeCloseTo(rear.clAFront + rear.clARear);
  });

  it('4: activeEngine follows a renamed engine id', () => {
    const d = createDefaultDesign('coupe');
    const e = d.engines[0];
    const raw = { ...d, engines: [e, { ...e, id: 'race engine' }], activeEngine: 'race engine' };
    const n = normalizeDesign(JSON.parse(JSON.stringify(raw)));
    expect(n.activeEngine).toBe('race_engine');
    expect(n.engines.map((x) => x.id)).toContain('race_engine');
    const dup = normalizeDesign(JSON.parse(JSON.stringify({ ...d, engines: [{ ...e, id: 'a b' }, { ...e, id: 'a_b' }], activeEngine: 'a_b' })));
    expect(new Set(dup.engines.map((x) => x.id)).size).toBe(2);
  });

  it('6/7: roll kinematics follow ride height; negative roll centre is kept', () => {
    const dims = axleDims(1.55, 0.32, { width: 0.225, radius: 0.32, rimRadius: 0.22 });
    const inp = (rideHeight: number): KinematicInput => ({ type: 'double_wishbone', dims, geo: {}, staticCamber: -1, staticToe: 0, travelBump: 0.075, travelDroop: 0.09, rideHeight });
    const a = rollBehaviour(inp(0)), b = rollBehaviour(inp(0.12));
    expect(b.rcMigration[0].height).not.toBeCloseTo(a.rcMigration[0].height, 3);
    expect(b.camberInRoll[0].outer).toBeCloseTo(-1, 5); // zero roll = static camber at any ride height
    expect(Number.isFinite(staticRollCentre(inp(0.12)))).toBe(true);
    const low = { ...inp(0), geo: { rollCentre: -0.05 } } as KinematicInput;
    expect(staticRollCentre(low)).toBeLessThan(0.0);
  });

  it('8/9: ratio helper uses the driven radius; helper follows the design', () => {
    expect(drivenTyreRadius(vehicle({ drive: 'FWD', front: axle(0.3), rear: axle(0.36) }))).toBe(0.3);
    expect(drivenTyreRadius(vehicle({ drive: 'RWD', front: axle(0.3), rear: axle(0.36) }))).toBe(0.36);
    expect(drivenTyreRadius(vehicle({ drive: 'AWD', primaryDrive: 'FWD', front: axle(0.3), rear: axle(0.36) }))).toBe(0.3);
  });

  it('11: a rev-limited CVT is reported as rev-limited', () => {
    const v = vehicle({ drive: 'RWD', torqueCurve: [[0, 900], [6000, 900], [6500, 300], [8000, 300]], gearRatios: Array.from({ length: 8 }, (_, i) => 10 * Math.pow(3 / 10, i / 7)) });
    const dl = { ...plainDriveline(v), type: 'cvt' as const };
    const t = topSpeedOf(v, dl);
    expect(t.limit).toBe('rev');
  });

  it('laptime: track description length is derived from the track', () => {
    for (const t of TRACKS) expect(trackDescription(t)).toContain(`${(trackLength(t) / 1000).toFixed(1)} km`);
    expect(trackLength(TRACKS[0])).toBeCloseTo(buildTrack(TRACKS[0]).length, -1);
  });
});
