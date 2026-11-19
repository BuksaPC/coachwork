/**
 * Engines (one part per variant in one slot), transmission + differentials + shafts, fuel tank.
 * Device chain (vanilla naming):
 *   mainEngine(combustionEngine, dummy 0) → clutch(frictionClutch) | torqueConverter | (dct: none)
 *   → gearbox(manualGearbox | sequentialGearbox | dctGearbox | automaticGearbox | cvtGearbox)
 *   FWD: → differential_F → wheelaxleFL/FR       RWD: → differential_R → wheelaxleRL/RR
 *   AWD: → transfercase(differential, out 1 = rear, out 2 = front driveshaft) → differential_R / driveshaft_F → differential_F
 */
import type { EngineSpec } from '../core/contracts';
import type { EngineVariant } from '../core/design';
import type { Vec3 } from '../core/mesh';
import { addNode, anchors, v3, type BuildCtx } from './ctx';
import { FLT_MAX, Part, type Props } from './jbeam';
import type { DiffType, DriveType, GearboxType } from './params';

const PSI_PER_BAR = 14.5038;

export interface EnginePlacement {
  centre: Vec3; // centre of the bottom face
  size: Vec3; // in body axes
}

export function enginePlacement(ctx: BuildCtx, spec: EngineSpec): EnginePlacement {
  const bay = ctx.layout.engineBay;
  const transverse = ctx.drivetrain['engine.orientation'] === 'transverse';
  const cx = (bay.min[0] + bay.max[0]) / 2;
  const cy = (bay.min[1] + bay.max[1]) / 2;
  const z = Math.max(bay.min[2], ctx.layout.floorZ + 0.05);
  const [sx, sy, sz] = spec.size;
  return { centre: [cx, cy, z], size: transverse ? [sy, sx, sz] : [sx, sy, sz] };
}

const interp = (curve: [number, number][], x: number): number => {
  if (!curve.length) return 0;
  if (x <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++)
    if (x <= curve[i][0]) {
      const [x0, y0] = curve[i - 1],
        [x1, y1] = curve[i];
      return y0 + ((y1 - y0) * (x - x0)) / Math.max(1e-9, x1 - x0);
    }
  return curve[curve.length - 1][1];
};

export function energyType(fuel: string): { type: string; density: number; supported: boolean } {
  const f = fuel.toLowerCase();
  if (f === 'diesel') return { type: 'diesel', density: 0.84, supported: true };
  if (f === 'gasoline' || f === 'petrol') return { type: 'gasoline', density: 0.74, supported: true };
  return { type: 'gasoline', density: 0.76, supported: false };
}

export interface EngineBuild {
  part: Part;
  variantId: string;
  group: string;
  massKg: number;
}

export function buildEngine(ctx: BuildCtx, variant: EngineVariant, spec: EngineSpec, index: number): EngineBuild {
  const { vid } = ctx;
  const group = `${vid}_engine`;
  const part = new Part(`${vid}_engine_${variant.id}`, `${vid}_engine`, { name: variant.name || `Engine ${index + 1}`, authors: ctx.design.meta.author || 'Coachwork', value: 5000 });
  const pl = enginePlacement(ctx, spec);
  const [w, l, h] = pl.size;
  const nodes: [string, Vec3, number, string[]][] = [];
  const m = Math.max(40, spec.massKg);
  for (const [zi, z] of [
    [0, pl.centre[2] + Math.min(0.08, h * 0.15)],
    [1, pl.centre[2] + h * 0.85]
  ] as const)
    for (const [yi, y] of [
      [1, pl.centre[1] - l * 0.4],
      [2, pl.centre[1] + l * 0.4]
    ] as const)
      for (const s of [1, -1]) {
        const id = `e${zi * 2 + yi}${s > 0 ? 'l' : 'r'}`;
        nodes.push([id, [pl.centre[0] + s * w * 0.4, y, z], (m * (zi === 0 ? 0.6 : 0.4)) / 4, zi === 0 ? ['engine_block'] : ['engine_block', 'engine_intake']]);
      }
  for (const [id, pos, mass, eg] of nodes)
    addNode(ctx, part, id, pos, mass, { group, engineGroup: eg, collision: true, selfCollision: false, frictionCoef: 0.5, nodeMaterial: '|NM_METAL', chemEnergy: false });
  const ids = nodes.map((n) => n[0]);
  const rigid = { beamSpring: 2501000, beamDamp: 250, beamDeform: 250000, beamStrength: FLT_MAX };
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) part.beam(ids[i], ids[j], rigid);
  // engine mounts to the body (soft); one named "engine" for breakTriggerBeam
  let named = false;
  for (const id of ids) {
    const p = ctx.nodes.get(id)!.pos;
    const bottom = id.startsWith('e1') || id.startsWith('e2');
    for (const a of anchors(ctx.bodyNodes, p, bottom ? 3 : 2)) {
      const props: Props = { beamSpring: 801000, beamDamp: 350, beamDeform: 90000, beamStrength: 260000 };
      if (!named) {
        props.name = 'engine';
        named = true;
      }
      part.beam(id, a.id, props);
    }
  }
  // ---- mainEngine ----
  const boostAt = (rpm: number) =>
    (spec.turbo ? interp(spec.turbo.boostCurve, rpm) : 0) + (spec.supercharger ? interp(spec.supercharger.boostCurve, rpm) : 0);
  const curve = [...spec.torqueCurve].sort((a, b) => a[0] - b[0]);
  const torque: unknown[] = [['rpm', 'torque']];
  // EngineSpec gives NET torque; BeamNG subtracts friction + dynamicFriction·ω itself, so add them back (gross),
  // then divide out forced induction because BeamNG's turbo/supercharger devices add the boost on top.
  for (const [rpm, nm] of curve) {
    const gross = nm + spec.friction + spec.dynamicFriction * ((rpm * 2 * Math.PI) / 60);
    torque.push([Math.round(rpm), Math.round((Math.max(0, rpm === 0 ? nm : gross) / (1 + Math.max(0, boostAt(rpm)))) * 10) / 10]);
  }
  const last = curve[curve.length - 1];
  if (last && last[0] < spec.maxRPM + 1000) torque.push([Math.round(spec.maxRPM + 1500), 0]);
  const fuel = energyType(spec.fuel);
  if (!fuel.supported) ctx.issues.push({ level: 'warning', where: `engine ${variant.id}`, message: `fuel "${spec.fuel}" has no BeamNG energy type; using gasoline` });
  const eta = Math.min(0.48, Math.max(0.15, 3.6 / ((spec.bsfcMin / 1000) * 43.4)));
  const iron = spec.thermal.blockMassKg > 0.33 * spec.massKg;
  const rel = Math.min(100, Math.max(0, spec.reliability)) / 100;
  const mainEngine: Props = {
    torque,
    idleRPM: Math.round(spec.idleRPM),
    maxRPM: Math.round(spec.maxRPM + 500),
    revLimiterRPM: Math.round(spec.maxRPM),
    revLimiterType: 'soft',
    inertia: spec.inertia,
    friction: spec.friction,
    dynamicFriction: spec.dynamicFriction,
    engineBrakeTorque: spec.engineBrakeTorque,
    burnEfficiency: [
      [0, r3(eta * 0.25)],
      [0.05, r3(eta * 0.55)],
      [0.4, r3(eta)],
      [0.7, r3(eta)],
      [1, r3(eta * 0.75)]
    ],
    'torqueReactionNodes:': ['e1l', 'e2l', 'e4r'],
    energyStorage: 'mainTank',
    requiredEnergyType: fuel.type,
    particulates: fuel.type === 'diesel' ? 0.2 : 0.04,
    thermalsEnabled: true,
    engineBlockMaterial: iron ? 'iron' : 'aluminum',
    oilVolume: spec.thermal.oilLitres,
    radiatorArea: spec.thermal.radiatorArea,
    radiatorEffectiveness: Math.round(16000 * Math.max(0.5, spec.thermal.radiatorArea / 0.37)),
    coolantVolume: spec.thermal.coolantLitres,
    radiatorFanType: 'electric',
    radiatorFanTemperature: 100,
    radiatorFanMaxAirSpeed: 2.5,
    thermostatTemperature: 90,
    cylinderWallTemperatureDamageThreshold: Math.round(120 + 60 * rel),
    headGasketDamageThreshold: Math.round(800000 + 1200000 * rel),
    pistonRingDamageThreshold: Math.round(800000 + 1200000 * rel),
    connectingRodDamageThreshold: Math.round(1000000 + 1500000 * rel),
    maxTorqueRating: Math.round(spec.peakTorque.nm * (1.3 + 0.6 * rel)),
    maxOverTorqueDamage: Math.round(200 + 500 * rel),
    waterDamage: { '[engineGroup]:': ['engine_intake'] },
    radiator: { '[engineGroup]:': ['radiator'] },
    engineBlock: { '[engineGroup]:': ['engine_block'] },
    breakTriggerBeam: 'engine',
    uiName: 'Engine',
    soundConfig: 'soundConfig',
    soundConfigExhaust: 'soundConfigExhaust'
  };
  const variables: unknown[] = [['name', 'type', 'unit', 'category', 'default', 'min', 'max', 'title', 'description']];
  if (spec.turbo) {
    const t = spec.turbo;
    const wg = Math.max(1, t.wastegateBar * PSI_PER_BAR);
    const maxPsi = Math.max(wg, t.maxBoostBar * PSI_PER_BAR);
    variables.push(['$wastegateStart', 'range', 'psi', 'Engine', r3(wg), 1, r3(Math.max(wg * 2, 30)), 'Turbo Boost Pressure', 'Pressure at which the wastegate begins to open', { stepDis: 0.5 }]);
    const scale = maxPsi / 23;
    const tb: Props = {
      hissLoopEvent: 'event:>Vehicle>Forced_Induction>Turbo_07>turbo_hiss_race',
      whineLoopEvent: 'event:>Vehicle>Forced_Induction>Turbo_07>turbo_spin_race',
      hissVolumePerPSI: 0.04,
      whineVolumePer10kRPM: 0.01,
      whinePitchPer10kRPM: 0.05,
      wastegateStart: '$wastegateStart',
      wastegateLimit: '$=$wastegateStart+2',
      maxExhaustPower: Math.round(4000 + 3000 * t.count),
      backPressureCoef: 0.00008,
      frictionCoef: 60,
      inertia: r3((1.5 + 8 * (1 - Math.min(1, Math.max(0, t.spoolFactor)))) / Math.sqrt(Math.max(1, t.count))),
      damageThresholdTemperature: 1400,
      pressureRatePSI: 50,
      pressurePSI: [
        [0, -3.5],
        [30000, r3(-1.5 * scale)],
        [60000, r3(12 * scale)],
        [90000, r3(23 * scale)],
        [150000, r3(37 * scale)],
        [200000, r3(46 * scale)],
        [250000, r3(51 * scale)],
        [300000, r3(55 * scale)]
      ],
      engineDef: engineDefFrom(t.boostCurve, t.maxBoostBar, t.spoolFactor, spec.maxRPM)
    };
    if (t.bovEnabled) {
      tb.bovSoundFileName = 'event:>Vehicle>Forced_Induction>Turbo_04>turbo_bov_race';
      tb.bovSoundVolumeCoef = 1.0;
      tb.bovSoundPressureCoef = 1.0;
    }
    part.data.turbocharger = tb;
    mainEngine.turbocharger = 'turbocharger';
  }
  if (spec.supercharger) {
    const sc = spec.supercharger;
    const per1k = Math.max(0.1, (sc.maxBoostBar * PSI_PER_BAR) / Math.max(1, spec.maxRPM / 1000));
    variables.push(['$scPressure', 'range', 'PSI', 'Engine', r3(per1k), r3(per1k * 0.3), r3(per1k * 2.5), 'Supercharger Pressure per 1kRPM', 'How much pressure the supercharger generates per 1000 RPM', { stepDis: 0.01 }]);
    part.data.supercharger = {
      whineLoopEvent: 'event:>Vehicle>Forced_Induction>Supercharger_02>supercharger',
      whineVolumePerPSI: 0.018,
      whinePitchPer10kRPM: 0.74,
      gearRatio: 1,
      clutchEngageRPM: 0,
      pressureRatePSI: 250,
      pressurePSIPer1kRPM: '$scPressure',
      crankLossPer1kRPM: 1.5,
      type: sc.type === 'twinscrew' ? 'twinScrew' : sc.type,
      lobes: sc.type === 'twinscrew' ? 3 : 2,
      twistedLobes: sc.type === 'twinscrew',
      boostController: [
        [0, 0.2],
        [100, 1]
      ]
    };
    mainEngine.supercharger = 'supercharger';
  }
  part.data.powertrain = [
    ['type', 'name', 'inputName', 'inputIndex'],
    ['combustionEngine', 'mainEngine', 'dummy', 0]
  ];
  part.data.mainEngine = mainEngine;
  const sample = spec.cylinders >= 8 ? 'V8_cross_engine' : 'V6';
  const snd = (gain: number): Props => ({
    sampleName: sample,
    mainGain: gain,
    maxLoadMix: 0.65,
    minLoadMix: 0,
    onLoadGain: 1,
    offLoadGain: 0.5,
    eqLowGain: 0,
    eqLowFreq: 100,
    eqLowWidth: 0.1,
    eqHighGain: 0,
    eqHighFreq: 6000,
    eqHighWidth: 0.1,
    fundamentalFrequencyCylinderCount: spec.cylinders,
    eqFundamentalGain: 0
  });
  part.data.soundConfig = snd(-6);
  part.data.soundConfigExhaust = snd(-4);
  part.data.vehicleController = {
    highShiftUpRPM: Math.round(spec.redlineRPM * 0.97),
    clutchLaunchStartRPM: Math.round(Math.min(spec.peakTorque.rpm, spec.idleRPM * 2.5)),
    clutchLaunchTargetRPM: Math.round(Math.min(spec.peakTorque.rpm, spec.idleRPM * 3))
  };
  if (variables.length > 1) part.data.variables = variables;
  return { part, variantId: variant.id, group, massKg: m };
}

function engineDefFrom(curve: [number, number][], maxBar: number, spool: number, maxRPM: number): unknown[] {
  const out: unknown[] = [];
  const steps = 10;
  for (let i = 0; i <= steps; i++) {
    const rpm = Math.round((maxRPM * 1.1 * i) / steps);
    const b = curve.length ? interp(curve, rpm) : (maxBar * i) / steps;
    const eff = i === 0 ? 0 : Math.min(1, Math.max(0.05, b / Math.max(0.05, maxBar)));
    out.push([rpm, r3(eff), r3(i === 0 ? 0 : Math.min(1, eff * (0.6 + 0.5 * Math.min(1, Math.max(0, spool)))))]);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------

export interface TransmissionBuild {
  part: Part;
  massKg: number;
  drive: DriveType;
  gearbox: GearboxType;
}

export function buildTransmission(ctx: BuildCtx, active: EngineSpec, diffNodes: { F: string | null; R: string | null }): TransmissionBuild {
  const { vid, drivetrain: d } = ctx;
  const drive = d.drive as DriveType;
  const gb = d['gearbox.type'] as GearboxType;
  const part = new Part(`${vid}_transmission`, `${vid}_transmission`, { name: `${gb === 'cvt' ? 'CVT' : `${d['gearbox.gears']}-speed ${gb}`} ${drive}`, authors: ctx.design.meta.author || 'Coachwork', value: 3000 });
  const variables: unknown[] = [['name', 'type', 'unit', 'category', 'default', 'min', 'max', 'title', 'description']];
  const vr = (n: string, unit: string, def: number, min: number, max: number, title: string, desc: string, extra: Props = {}) =>
    variables.push([n, 'range', unit, extra.category ?? 'Transmission', r3(def), r3(Math.min(min, def)), r3(Math.max(max, def)), title, desc, Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'category'))]);

  // gearbox node behind (longitudinal) or beside (transverse) the engine
  const pl = enginePlacement(ctx, active);
  const transverse = d['engine.orientation'] === 'transverse';
  const front = ctx.layout.enginePlacement === 'front';
  const gpos: Vec3 = transverse
    ? [pl.centre[0] - pl.size[0] / 2 - 0.15, pl.centre[1], pl.centre[2] + 0.12]
    : [pl.centre[0], pl.centre[1] + (front ? 1 : -1) * (pl.size[1] / 2 + 0.25), pl.centre[2] + 0.1];
  const gbMass = { manual: 42, sequential: 38, dct: 75, automatic: 80, cvt: 70 }[gb] + (drive === 'AWD' ? 28 : 0);
  addNode(ctx, part, 'tra1', gpos, gbMass, { group: `${vid}_transmission`, collision: true, selfCollision: false, frictionCoef: 0.5, nodeMaterial: '|NM_METAL' });
  for (const e of ['e1l', 'e1r', 'e3l', 'e3r', 'e2l', 'e2r'])
    part.beam('tra1', e, { beamSpring: 2001000, beamDamp: 250, beamDeform: 175000, beamStrength: FLT_MAX, optional: true });
  for (const a of anchors(ctx.bodyNodes, gpos, 3)) part.beam('tra1', a.id, { beamSpring: 601000, beamDamp: 250, beamDeform: 90000, beamStrength: 260000 });

  const rows: unknown[] = [['type', 'name', 'inputName', 'inputIndex']];
  const gears = Math.round(d['gearbox.gears'] as number);
  let gbInput = 'mainEngine';
  if (gb === 'manual' || gb === 'sequential') {
    rows.push(['frictionClutch', 'clutch', 'mainEngine', 1]);
    gbInput = 'clutch';
    part.data.clutch = { uiName: 'Clutch', additionalEngineInertia: 0.06, clutchMass: 5, ...(gb === 'sequential' ? { clutchFreePlay: 0.75, lockSpringCoef: 0.25 } : {}) };
  } else if (gb === 'automatic' || gb === 'cvt') {
    rows.push(['torqueConverter', 'torqueConverter', 'mainEngine', 1]);
    gbInput = 'torqueConverter';
    part.data.torqueConverter = { uiName: 'Torque Converter', converterDiameter: 0.25, converterStiffness: 10, couplingAVRatio: 0.95, stallTorqueRatio: 1.9, lockupClutchTorque: Math.round(active.peakTorque.nm * 1.6) };
  }
  const devType = { manual: 'manualGearbox', sequential: 'sequentialGearbox', dct: 'dctGearbox', automatic: 'automaticGearbox', cvt: 'cvtGearbox' }[gb];
  rows.push([devType, 'gearbox', gbInput, 1]);
  const gearbox: Props = { uiName: 'Gearbox', friction: 4, dynamicFriction: 0.0005, torqueLossCoef: 0.01, 'gearboxNode:': ['tra1'] };
  if (gb === 'cvt') {
    vr('$cvt_low', ':1', d['gearbox.cvtLow'] as number, 1, 6, 'CVT Lowest Ratio', 'Ratio at standstill', { stepDis: 0.01 });
    vr('$cvt_high', ':1', d['gearbox.cvtHigh'] as number, 0.2, 2, 'CVT Highest Ratio', 'Overdrive ratio', { stepDis: 0.01 });
    gearbox.minGearRatio = '$cvt_high';
    gearbox.maxGearRatio = '$cvt_low';
    gearbox.oneWayViscousCoef = 30;
    gearbox.parkLockTorque = 2000;
  } else {
    vr('$gear_R', ':1', d['gearbox.reverse'] as number, 0.5, 8, 'Reverse Gear Ratio', 'Torque multiplication ratio', { stepDis: 0.01 });
    const ratios: unknown[] = ['$=-$gear_R', 0];
    for (let i = 1; i <= gears; i++) {
      vr(`$gear_${i}`, ':1', d[`gearbox.gear${i}`] as number, 0.2, 8, `Gear ${i} Ratio`, 'Torque multiplication ratio', { stepDis: 0.01 });
      ratios.push(`$gear_${i}`);
    }
    gearbox.gearRatios = ratios;
    if (gb === 'automatic' || gb === 'dct') {
      gearbox.parkLockTorque = 2500;
      gearbox.oneWayViscousCoef = 50;
      gearbox.shiftEfficiency = 1;
      gearbox.gearChangeTime = gb === 'dct' ? 0.08 : 0.25;
    }
    if (gb === 'dct') gearbox.additionalEngineInertia = 0.05;
  }
  part.data.gearbox = gearbox;
  const vc: Props = { calculateOptimalLoadShiftPoints: true, shiftDownRPMOffsetCoef: 1.25 };
  if (gb === 'automatic') Object.assign(vc, { automaticModes: 'PRND21', transmissionGearChangeDelay: 1.5, aggressionSmoothingUp: 1.25, aggressionSmoothingDown: 0.5, gearboxDecisionSmoothingUp: 2, gearboxDecisionSmoothingDown: 2 });
  if (gb === 'dct') Object.assign(vc, { automaticModes: 'PRNDSM', aggressionHoldOffThrottleDelay: 2, autoDownShiftInM: false });
  if (gb === 'cvt') Object.assign(vc, { automaticModes: 'PRNDS', cvtHighRPM: Math.round(active.peakPower.rpm * 0.9), cvtLowRPM: Math.round(active.idleRPM * 1.4), torqueConverterLockupRPM: Math.round(active.idleRPM * 2.5), aggressionSmoothingDown: 0.5, cvtAggression: 0.1, aggressionHoldOffThrottleDelay: 0 });
  part.data.vehicleController = vc;

  vr('$finaldrive', ':1', d['gearbox.finalDrive'] as number, 1.5, 8, 'Final Drive Gear Ratio', 'Torque multiplication ratio', { stepDis: 0.01, category: 'Differentials' });
  const diff = (where: 'front' | 'rear' | 'centre', name: string, input: string, index: number, gearRatio: number | string) => {
    const t = d[`diff.${where}.type`] as DiffType;
    const sub = where === 'centre' ? 'Center' : where === 'front' ? 'Front' : 'Rear';
    const suf = where === 'centre' ? 'C' : where === 'front' ? 'F' : 'R';
    const props: Props = { diffType: t, gearRatio, friction: 4, uiName: `${sub} Differential`, defaultVirtualInertia: where === 'centre' ? 0.1 : 0.25 };
    if (t === 'lsd') {
      vr(`$lsdpreload_${suf}`, 'N/m', d[`diff.${where}.preload`] as number, 0, 1000, 'Pre-load Torque', 'Initial cross torque between wheels', { category: 'Differentials', subCategory: sub });
      vr(`$lsdlockcoef_${suf}`, '', d[`diff.${where}.powerLock`] as number, 0, 1, 'Power Lock Rate', 'Additional locking torque proportional to engine torque', { category: 'Differentials', subCategory: sub, minDis: 0, maxDis: 100 });
      vr(`$lsdlockcoefrev_${suf}`, '', d[`diff.${where}.coastLock`] as number, 0, 1, 'Coast Lock Rate', 'Additional locking torque proportional to engine braking', { category: 'Differentials', subCategory: sub, minDis: 0, maxDis: 100 });
      Object.assign(props, { lsdPreload: `$lsdpreload_${suf}`, lsdLockCoef: `$lsdlockcoef_${suf}`, lsdRevLockCoef: `$lsdlockcoefrev_${suf}` });
    } else if (t === 'viscous') {
      const vc2 = d[`diff.${where}.viscous`] as number;
      Object.assign(props, { viscousCoef: vc2, viscousTorque: Math.round(vc2 * 40) });
    } else if (t === 'locked') {
      props.lockTorque = 10000;
    }
    if (where === 'centre') {
      vr('$difftorquesplit_C', '', d['awd.rearSplit'] as number, 0, 1, 'Base Torque Split', 'Fraction of torque to the rear wheels', { category: 'Differentials', subCategory: 'Center', minDis: 0, maxDis: 100 });
      props.diffTorqueSplit = '$difftorquesplit_C';
    }
    rows.push(['differential', name, input, index, props]);
  };
  const shafts = (axle: 'F' | 'R', from: string) => {
    for (const [side, idx] of [
      ['L', 1],
      ['R', 2]
    ] as const) {
      const w = `${axle}${side}`;
      rows.push(['shaft', `wheelaxle${w}`, from, idx, { connectedWheel: w, breakTriggerBeam: `axle_${w}`, uiName: `${axle === 'F' ? 'Front' : 'Rear'} ${side === 'L' ? 'Left' : 'Right'} Axle`, friction: 1, electricsName: `wheelaxle${w}` }]);
    }
  };
  if (drive === 'AWD') {
    diff('centre', 'transfercase', 'gearbox', 1, 1);
    diff('rear', 'differential_R', 'transfercase', 1, '$finaldrive');
    rows.push(['shaft', 'driveshaft_F', 'transfercase', 2, { uiName: 'Front Driveshaft', friction: 1, electricsName: 'driveshaft_F' }]);
    diff('front', 'differential_F', 'driveshaft_F', 1, '$finaldrive');
    shafts('F', 'differential_F');
    shafts('R', 'differential_R');
  } else if (drive === 'FWD') {
    diff('front', 'differential_F', 'gearbox', 1, '$finaldrive');
    shafts('F', 'differential_F');
  } else {
    diff('rear', 'differential_R', 'gearbox', 1, '$finaldrive');
    shafts('R', 'differential_R');
  }
  part.data.powertrain = rows;
  part.data.variables = variables;
  void diffNodes;
  return { part, massKg: gbMass, drive, gearbox: gb };
}

export interface FuelTankBuild {
  part: Part;
  fuelKg: number;
  tankKg: number;
}

export function buildFuelTank(ctx: BuildCtx, spec: EngineSpec): FuelTankBuild {
  const { vid, layout } = ctx;
  const litres = ctx.chassis['fuel.tankLitres'] as number;
  const fuel = energyType(spec.fuel);
  const part = new Part(`${vid}_fueltank`, `${vid}_fueltank`, { name: `${litres} L Fuel Tank`, authors: ctx.design.meta.author || 'Coachwork', value: 300 });
  part.data.variables = [
    ['name', 'type', 'unit', 'category', 'default', 'min', 'max', 'title', 'description'],
    ['$fuel', 'range', 'L', 'Chassis', litres, 0, litres, 'Fuel Volume', 'Initial fuel volume', { stepDis: 0.5 }]
  ];
  part.data.energyStorage = [
    ['type', 'name'],
    ['fuelTank', 'mainTank']
  ];
  part.data.mainTank = { energyType: fuel.type, fuelCapacity: litres, startingFuelCapacity: '$fuel', fuel: { '[engineGroup]:': ['fuel'] }, breakTriggerBeam: 'fuelTank' };
  // under the rear seat, ahead of the rear axle (ahead of the front axle region for rear engines too)
  const y = layout.enginePlacement === 'rear' ? layout.frontAxleY + 0.55 : layout.rearAxleY - 0.5;
  const z = layout.floorZ + 0.12;
  const tankKg = 8 + litres * 0.1;
  const ids: string[] = [];
  for (const [i, dx, dy, dz] of [
    [1, 0.25, -0.15, 0],
    [2, -0.25, -0.15, 0],
    [3, 0.25, 0.15, 0],
    [4, -0.25, 0.15, 0],
    [5, 0, 0, 0.16]
  ] as const) {
    const id = `ft${i}`;
    addNode(ctx, part, id, [dx, y + dy, z + dz], tankKg / 5, { group: `${vid}_fueltank`, engineGroup: 'fuel', collision: true, selfCollision: false, frictionCoef: 0.5, nodeMaterial: '|NM_PLASTIC' });
    ids.push(id);
  }
  const rigid = { beamSpring: 801000, beamDamp: 80, beamDeform: 20000, beamStrength: FLT_MAX };
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) part.beam(ids[i], ids[j], i === 0 && j === 3 ? { ...rigid, name: 'fuelTank' } : rigid);
  for (const id of ids) for (const a of anchors(ctx.bodyNodes, ctx.nodes.get(id)!.pos, 4)) part.beam(id, a.id, { beamSpring: 801000, beamDamp: 80, beamDeform: 40000, beamStrength: 120000 });
  return { part, fuelKg: litres * fuel.density, tankKg };
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
export { v3 };
