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
import { meshBounds, type MeshData, type Vec3 } from '../core/mesh';
import { addNode, anchors, v3, type BuildCtx } from './ctx';
import { FLT_MAX, Part, type Props } from './jbeam';
import type { DiffType, DriveType, GearboxType } from './params';
import { CLUTCH_INFO, gearboxMassKg, lockSpecFromValues } from '../analysis/drivetrain';
import { motorTorqueAt } from '../engine/hybrid';
import { buildElectricEngine, separateAxleMotor } from './electric';
import { engineDamageFields, turboDamageTemperature } from './engine-damage';

const PSI_PER_BAR = 14.5038;

export interface EnginePlacement {
  centre: Vec3; // centre of the bottom face
  size: Vec3; // in body axes
}

export function enginePlacement(ctx: BuildCtx, spec: EngineSpec, meshes: MeshData[] = []): EnginePlacement {
  if (meshes.length) {
    const b = meshBounds(meshes);
    if (b.min.every(Number.isFinite) && b.max.every(Number.isFinite))
      return { centre: [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, b.min[2]], size: v3.sub(b.max, b.min) };
  }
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

export function energyType(fuel: string): { type: string; density: number; capacityScale: number; supported: boolean; label: string } {
  const f = fuel.toLowerCase();
  if (f === 'diesel') return { type: 'diesel', density: 0.84, capacityScale: 1, supported: true, label: 'Diesel' };
  if (f === 'gasoline' || f === 'petrol') return { type: 'gasoline', density: 0.74, capacityScale: 1, supported: true, label: 'Gasoline' };
  if (f === 'e85' || f === 'ethanol') return { type: 'gasoline', density: 0.79, capacityScale: 0.72, supported: false, label: 'E85' };
  if (f === 'methanol') return { type: 'gasoline', density: 0.79, capacityScale: 0.49, supported: false, label: 'Methanol' };
  if (f === 'lpg') return { type: 'gasoline', density: 0.54, capacityScale: 0.75, supported: false, label: 'LPG' };
  if (f === 'cng') return { type: 'gasoline', density: 0.18, capacityScale: 0.28, supported: false, label: 'CNG' };
  return { type: 'gasoline', density: 0.74, capacityScale: 1, supported: false, label: fuel || 'Gasoline' };
}

const BAR_PER_PSI = 1 / PSI_PER_BAR;

/**
 * What the native supercharger device delivers: pressure = pressurePSIPer1kRPM * rpm / 1000 (linear in engine rpm; its
 * boostController maps throttle, not rpm). Neither a positive-displacement blower (near-flat boost from low rpm) nor a
 * centrifugal one (rising ~rpm^2) is linear, so the device slope is the least-squares fit of the model's boostCurve through the
 * origin over the usable rev range. The torque table is then divided by THIS device boost (not the model boost), so the
 * net torque BeamNG produces equals the UI curve; only the boost gauge/whine follow the fitted line.
 */
export function superchargerDevice(sc: NonNullable<EngineSpec['supercharger']>, idleRPM: number, maxRPM: number): { psiPer1k: number; boostBarAt: (rpm: number) => number; worstRelErr: number } {
  let num = 0, den = 0;
  for (let rpm = Math.max(500, idleRPM); rpm <= maxRPM; rpm += 250) {
    const k = rpm / 1000;
    num += interp(sc.boostCurve, rpm) * k;
    den += k * k;
  }
  const barPer1k = den > 0 ? Math.max(0, num / den) : 0;
  const psiPer1k = Math.max(0.1, barPer1k * PSI_PER_BAR);
  const boostBarAt = (rpm: number) => psiPer1k * (rpm / 1000) * BAR_PER_PSI;
  let worstRelErr = 0;
  for (let rpm = Math.max(1000, idleRPM * 1.5); rpm <= maxRPM; rpm += 500) worstRelErr = Math.max(worstRelErr, Math.abs(boostBarAt(rpm) - interp(sc.boostCurve, rpm)) / Math.max(0.05, sc.maxBoostBar));
  return { psiPer1k, boostBarAt, worstRelErr };
}

export interface EngineBuild {
  part: Part;
  variantId: string;
  group: string;
  massKg: number;
}

export function buildEngine(ctx: BuildCtx, variant: EngineVariant, spec: EngineSpec, index: number, meshes: MeshData[] = []): EngineBuild {
  if (spec.electric) return buildElectricEngine(ctx, variant, spec, meshes);
  const { vid } = ctx;
  const group = `${vid}_engine`;
  const part = new Part(`${vid}_engine_${variant.id}`, `${vid}_engine`, { name: variant.name || `Engine ${index + 1}`, authors: ctx.design.meta.author || 'Coachwork', value: 5000 });
  const pl = enginePlacement(ctx, spec, meshes);
  const [w, l, h] = pl.size;
  const nodes: [string, Vec3, number, string[]][] = [];
  const m = Math.max(40, spec.massKg);
  // Removable nitrous hardware rides on its own bottle node, and a separate e-axle motor sits at its axle: neither is also on the engine block.
  const eAxleDrive = separateAxleMotor(spec.hybrid, ctx.drivetrain.drive as DriveType);
  const axleKg = eAxleDrive ? Math.max(0, spec.hybrid?.axleMotorMassKg ?? 0) : 0;
  const nitrousKg = spec.nitrous ? nitrousMass(spec) : 0;
  const mEngine = Math.max(40, spec.massKg - axleKg - nitrousKg);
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
        nodes.push([id, [pl.centre[0] + s * w * 0.4, y, z], (mEngine * (zi === 0 ? 0.6 : 0.4)) / 4, zi === 0 ? ['engine_block'] : ['engine_block', 'engine_intake']]);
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
      const props: Props = { beamSpring: 801000, beamDamp: Math.round(Math.max(350, 3.5 * mEngine)), beamDeform: 90000, beamStrength: 260000 };
      if (!named) {
        props.name = 'engine';
        named = true;
      }
      part.beam(id, a.id, props);
    }
  }
  // e-axle motor, inverter and reducer: four nodes at the axle it drives, so vehicle mass and weight distribution follow the motor
  if (eAxleDrive && axleKg > 0) {
    const ay = eAxleDrive === 'F' ? ctx.layout.frontAxleY : ctx.layout.rearAxleY;
    const az = ctx.layout.floorZ + 0.12;
    const mids: string[] = [];
    for (const [i, dx, dy] of [[1, 0.18, -0.12], [2, -0.18, -0.12], [3, 0.18, 0.12], [4, -0.18, 0.12]] as const) {
      const id = `hm${i}`;
      addNode(ctx, part, id, [dx, ay + dy, az], axleKg / 4, { group, engineGroup: 'hybrid_motor', collision: true, selfCollision: false, frictionCoef: 0.5, nodeMaterial: '|NM_METAL' });
      mids.push(id);
    }
    for (let i = 0; i < mids.length; i++) {
      for (let j = i + 1; j < mids.length; j++) part.beam(mids[i], mids[j], rigid);
      for (const a of anchors(ctx.bodyNodes, ctx.nodes.get(mids[i])!.pos, 3)) part.beam(mids[i], a.id, { beamSpring: 801000, beamDamp: 180, beamDeform: 90000, beamStrength: 260000 });
    }
  }
  // ---- mainEngine ----
  const scDev = spec.supercharger ? superchargerDevice(spec.supercharger, spec.idleRPM, spec.maxRPM) : undefined;
  const boostAt = (rpm: number) => (spec.turbo ? interp(spec.turbo.boostCurve, rpm) : 0) + (scDev ? scDev.boostBarAt(rpm) : 0);
  const eAxle = eAxleDrive;
  if (spec.hybrid && spec.hybrid.placement !== 'crank' && !eAxle) ctx.issues.push({ level: 'warning', where: `engine ${variant.id}`, message: `The ${spec.hybrid.placement === 'front_axle' ? 'front' : 'rear'} e-axle motor sits on an axle the combustion drive already powers, so it is exported as crank assist instead of a separate axle.` });
  const curve = [...(spec.failure?.status === 'willFail' ? spec.failure.undamagedTorqueCurve ?? spec.torqueCurve : spec.torqueCurve)].sort((a, b) => a[0] - b[0]);
  const torque: unknown[] = [['rpm', 'torque']];
  // EngineSpec gives NET torque; BeamNG subtracts friction + dynamicFriction·ω itself, so add them back (gross),
  // then divide out forced induction because BeamNG's turbo/supercharger devices add the boost on top.
  for (const [rpm, nm] of curve) {
    const assist = spec.hybrid && !eAxle ? motorTorqueAt(spec.hybrid, rpm) : 0;
    const gross = spec.failure?.status === 'impossible' ? 0 : nm + assist + spec.friction + spec.dynamicFriction * ((rpm * 2 * Math.PI) / 60);
    torque.push([Math.round(rpm), Math.round((Math.max(0, rpm === 0 ? nm : gross) / (1 + Math.max(0, boostAt(rpm)))) * 10) / 10]);
  }
  const last = curve[curve.length - 1];
  const physicalTop = Math.max(spec.maxRPM, spec.failure?.mechanicalRPM ?? spec.maxRPM);
  if (last && last[0] < physicalTop + 1000) torque.push([Math.round(physicalTop + 1500), 0]);
  const fuel = energyType(spec.fuel);
  if (!fuel.supported) ctx.issues.push({ level: 'warning', where: `engine ${variant.id}`, message: `fuel "${spec.fuel}" uses gasoline energy storage scaled to ${Math.round(fuel.capacityScale * 100)}% energy per design litre` });
  const eta = Math.min(0.48, Math.max(0.15, 3.6 / ((spec.bsfcMin / 1000) * (spec.fuelLhvMJkg ?? 43.4))));
  // Iron and CGI blocks are iron thermally; older specs without the material fall back to the block's mass share.
  const iron = spec.blockMaterial ? spec.blockMaterial === 'iron' || spec.blockMaterial === 'cgi' : spec.thermal.blockMassKg > 0.33 * spec.massKg;
  const rel = Math.min(100, Math.max(0, spec.reliability)) / 100;
  const mainEngine: Props = {
    torque,
    idleRPM: Math.round(spec.idleRPM),
    maxRPM: Math.round(spec.maxRPM + 500),
    revLimiterRPM: Math.round(spec.maxRPM),
    revLimiterType: 'soft',
    inertia: spec.inertia * (typeof ctx.drivetrain['driveline.flywheel'] === 'number' ? (ctx.drivetrain['driveline.flywheel'] as number) : 1),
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
    coolantVolume: Math.max(.1, spec.thermal.coolantLitres),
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
  Object.assign(mainEngine, engineDamageFields(spec, mainEngine));
  if (spec.failure && ['willFail', 'impossible'].includes(spec.failure.status)) ctx.issues.push({
    level: 'warning', where: `engine ${variant.id}`,
    message: `${spec.failure.status === 'impossible' ? 'Impossible engine (no combustion torque)' : 'Engine failure envelope'}: ${spec.failure.firstFailure?.label}. Native over-rev, over-torque and thermal thresholds approximate damage; knock, oil starvation, belt slip and turbo overspeed have no confirmed direct per-mode inputs. Verify in game.`
  });
  applyEcu(part, mainEngine, variables, spec);
  if (spec.ecu?.antiLag) ctx.issues.push({ level: 'warning', where: `engine ${variant.id}`, message: 'Anti-lag response is baked into model curves; no confirmed native anti-lag field or tuning toggle. Verify in game.' });
  if (spec.turbo) {
    const t = spec.turbo;
    if (t.boostCutBar) ctx.issues.push({ level: 'warning', where: `engine ${variant.id}`, message: 'Boost-cut torque is baked into the model curve; runtime overboost protection is not exported (no confirmed native field). Verify in game.' });
    const flowCurve = t.flowBoostCurve ?? t.boostCurve;
    const flowMax = Math.max(0, ...flowCurve.map(p => p[1]));
    const wg = Math.max(0, t.wastegateBar * PSI_PER_BAR);
    const controlled = t.controllerEnabled ?? false;
    variables.push(['$wastegateStart', 'range', 'psi', 'Engine', r3(wg), 0, r3(Math.max(wg * 2, 45)), 'Wastegate Spring Pressure', 'Mechanical base boost; electronic target cannot be lower', { stepDis: 0.5 }]);
    if (controlled) {
      const target = (t.targetBoostBar ?? t.maxBoostBar) * PSI_PER_BAR;
      variables.push(['$boostTarget', 'range', 'psi', 'Engine', r3(target), 0, r3(Math.max(target * 2, 60)), 'Boost Controller Target', 'Electronic target, bounded below by wastegate spring and above by turbo flow', { stepDis: 0.5 }]);
    }
    const gate = controlled ? 'max($wastegateStart,$boostTarget)' : '$wastegateStart';
    const tb: Props = {
      hissLoopEvent: 'event:>Vehicle>Forced_Induction>Turbo_07>turbo_hiss_race',
      whineLoopEvent: 'event:>Vehicle>Forced_Induction>Turbo_07>turbo_spin_race',
      hissVolumePerPSI: 0.04,
      whineVolumePer10kRPM: 0.01,
      whinePitchPer10kRPM: 0.05,
      wastegateStart: controlled ? `$=${gate}` : '$wastegateStart',
      wastegateLimit: `$=${gate}+2`,
      maxExhaustPower: Math.round(t.maxExhaustPower ?? (4000 + 3000 * t.count)),
      backPressureCoef: 0.00008,
      frictionCoef: t.frictionCoef ?? 60,
      inertia: r3(t.turboInertia ?? (1.5 + 8 * (1 - Math.min(1, Math.max(0, t.spoolFactor)))) / Math.sqrt(Math.max(1, t.count))),
      damageThresholdTemperature: turboDamageTemperature(spec),
      pressureRatePSI: 50,
      pressurePSI: pressureMapFrom(flowCurve, flowMax),
      engineDef: engineDefFrom(flowCurve, flowMax, t.spoolFactor, spec.maxRPM)
    };
    if (t.bovEnabled) {
      tb.bovSoundFileName = 'event:>Vehicle>Forced_Induction>Turbo_04>turbo_bov_race';
      tb.bovSoundVolumeCoef = t.bovType === 'recirculating' ? 0.25 : 1.0;
      tb.bovSoundPressureCoef = 1.0;
    }
    part.data.turbocharger = tb;
    mainEngine.turbocharger = 'turbocharger';
  }
  if (spec.supercharger) {
    const sc = spec.supercharger;
    const per1k = scDev!.psiPer1k;
    if (scDev!.worstRelErr > 0.35) ctx.issues.push({ level: 'warning', where: `engine ${variant.id}`, message: `The native supercharger boost is linear in rpm, so the ${sc.type} boost curve is approximated by a fitted line (up to ${Math.round(scDev!.worstRelErr * 100)}% of peak boost off); the torque table is corrected so net torque still follows the editor curve.` });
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
  const powertrain: unknown[] = [
    ['type', 'name', 'inputName', 'inputIndex'],
    ['combustionEngine', 'mainEngine', 'dummy', 0]
  ];
  if (spec.hybrid && eAxle) {
    const h = spec.hybrid, axle = eAxle;
    const diffName = `hybridDifferential_${axle}`;
    powertrain.push(['electricMotor', 'hybridMotor', 'dummy', 0]);
    powertrain.push(['differential', diffName, 'hybridMotor', 1, { diffType: 'open', gearRatio: ctx.drivetrain['gearbox.finalDrive'], friction: 2, uiName: `${axle === 'F' ? 'Front' : 'Rear'} E-Axle Differential`, defaultVirtualInertia: 0.1 }]);
    for (const [side, output] of [['L', 1], ['R', 2]] as const) {
      const w = `${axle}${side}`;
      powertrain.push(['shaft', `hybridWheelaxle${w}`, diffName, output, { connectedWheel: w, breakTriggerBeam: `axle_${w}`, uiName: `${w} E-Axle`, friction: 1, electricsName: `hybridWheelaxle${w}` }]);
    }
    part.data.hybridMotor = {
      torque: [['rpm', 'torque'], ...(h.assistTorqueCurve ?? h.motorTorqueCurve).map(([rpm, nm]) => [Math.round(rpm), r3(nm)])],
      maxRPM: h.motorMaxRpm,
      inertia: 0.08,
      friction: 0.5,
      dynamicFriction: 0.0002,
      electricalEfficiency: [[0, 0.8], [0.2, 0.92], [0.8, 0.95], [1, 0.9]],
      energyStorage: ['mainBattery'],
      regenTorque: r3(h.motorNm * h.regen),
      maxRegenPower: r3(h.motorKw * 1000 * h.regen),
      uiName: `${axle === 'F' ? 'Front' : 'Rear'} E-Axle Motor`
    };
  }
  part.data.powertrain = powertrain;
  part.data.mainEngine = mainEngine;
  if (spec.hybrid) {
    const h = spec.hybrid;
    part.data.energyStorage = [['type', 'name'], ['electricBattery', 'mainBattery']];
    part.data.mainBattery = {
      energyType: 'electricEnergy',
      energyCapacity: Math.round(h.batteryKWh * 3.6e6),
      startingEnergyCapacity: Math.round(h.batteryKWh * 3.6e6),
      batteryVoltage: h.batteryVoltage,
      regenEfficiency: r3(h.regen),
      maxRegenPower: Math.round(h.motorKw * 1000 * h.regen),
      battery: { '[engineGroup]:': ['battery'] }
    };
    const bw = Math.max(0.35, Math.min(ctx.layout.width * 0.55, 0.75));
    const bl = Math.max(0.5, Math.min(ctx.layout.wheelbase * 0.45, 1.25));
    const by = (ctx.layout.cabin.min[1] + ctx.layout.cabin.max[1]) / 2;
    const bz = ctx.layout.floorZ + 0.035;
    const bids: string[] = [];
    for (const [i, x, yy] of [[1, bw, -bl], [2, -bw, -bl], [3, bw, bl], [4, -bw, bl]] as const) {
      const id = `bt${i}`;
      addNode(ctx, part, id, [x, by + yy, bz], h.batteryMassKg / 4, { group: `${vid}_battery`, engineGroup: 'battery', collision: true, selfCollision: false, frictionCoef: 0.7, nodeMaterial: '|NM_METAL' });
      bids.push(id);
    }
    for (let i = 0; i < bids.length; i++) {
      for (let j = i + 1; j < bids.length; j++) part.beam(bids[i], bids[j], rigid);
      for (const a of anchors(ctx.bodyNodes, ctx.nodes.get(bids[i])!.pos, 4)) part.beam(bids[i], a.id, { beamSpring: 801000, beamDamp: 120, beamDeform: 50000, beamStrength: 160000 });
    }
  }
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
  return { part, variantId: variant.id, group, massKg: mEngine + axleKg + nitrousKg };
}

/**
 * Native pressurePSI is SHAFT rpm, not engine rpm. Infer approximate shaft speed
 * from compressor head (pressure ~ tip-speed²), using model-sampled pressures.
 * engineDef separately carries the model's engine-rpm boost shape. This is a
 * synthesized map, not a measured compressor map; verify in game.
 */
function pressureMapFrom(curve: [number, number][], maxBar: number): [number, number][] {
  const rows = new Map<number, number>([[0, 0]]);
  if (maxBar <= 0) return [[0, 0], [200000, 0]];
  for (const [, bar] of curve) {
    const pressure = Math.max(0, bar);
    const shaftRpm = Math.round(200000 * Math.sqrt(pressure / maxBar));
    rows.set(shaftRpm, r3(pressure * PSI_PER_BAR));
  }
  return [...rows.entries()].sort((a, b) => a[0] - b[0]);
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

export function buildTransmission(ctx: BuildCtx, active: EngineSpec, diffNodes: { F: string | null; R: string | null }, engineMeshes: MeshData[] = []): TransmissionBuild {
  const { vid, drivetrain: d } = ctx;
  const drive = d.drive as DriveType;
  const gb = d['gearbox.type'] as GearboxType;
  const part = new Part(`${vid}_transmission`, `${vid}_transmission`, { name: `${gb === 'cvt' ? 'CVT' : `${d['gearbox.gears']}-speed ${gb}`} ${drive}`, authors: ctx.design.meta.author || 'Coachwork', value: 3000 });
  const variables: unknown[] = [['name', 'type', 'unit', 'category', 'default', 'min', 'max', 'title', 'description']];
  const vr = (n: string, unit: string, def: number, min: number, max: number, title: string, desc: string, extra: Props = {}) =>
    variables.push([n, 'range', unit, extra.category ?? 'Transmission', r3(def), r3(Math.min(min, def)), r3(Math.max(max, def)), title, desc, Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'category'))]);

  // gearbox node behind (longitudinal) or beside (transverse) the engine
  const pl = enginePlacement(ctx, active, engineMeshes);
  const transverse = d['engine.orientation'] === 'transverse';
  const front = ctx.layout.enginePlacement === 'front';
  const gpos: Vec3 = transverse
    ? [pl.centre[0] - pl.size[0] / 2 - 0.15, pl.centre[1], pl.centre[2] + 0.12]
    : [pl.centre[0], pl.centre[1] + (front ? 1 : -1) * (pl.size[1] / 2 + 0.25), pl.centre[2] + 0.1];
  const clutchType = d['clutch.type'] === 'twin' ? 'twin' : 'single';
  const gbMass = gearboxMassKg(gb, drive, clutchType);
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
    const ci = CLUTCH_INFO[clutchType];
    const cap = typeof d['clutch.capacity'] === 'number' ? (d['clutch.capacity'] as number) : 0;
    part.data.clutch = { uiName: 'Clutch', additionalEngineInertia: ci.inertia, clutchMass: ci.massKg, ...(cap > 0 ? { maxClutchTorque: Math.round(cap) } : {}), ...(gb === 'sequential' ? { clutchFreePlay: 0.75, lockSpringCoef: 0.25 } : {}) };
  } else if (gb === 'automatic' || gb === 'cvt') {
    rows.push(['torqueConverter', 'torqueConverter', 'mainEngine', 1]);
    gbInput = 'torqueConverter';
    const stall = typeof d['converter.stall'] === 'number' ? (d['converter.stall'] as number) : 2200;
    const trq = typeof d['converter.torqueRatio'] === 'number' ? (d['converter.torqueRatio'] as number) : 1.9;
    // converterStiffness scales the torque the pump absorbs, so it falls with the square of the stall speed (10 at 2200 rpm)
    part.data.torqueConverter = { uiName: 'Torque Converter', converterDiameter: 0.25, converterStiffness: r3(10 * (2200 / stall) ** 2), couplingAVRatio: 0.95, stallTorqueRatio: trq, lockupClutchTorque: d['converter.lockup'] === false ? 0 : Math.round(active.peakTorque.nm * 1.6) };
  }
  const devType = { manual: 'manualGearbox', sequential: 'sequentialGearbox', dct: 'dctGearbox', automatic: 'automaticGearbox', cvt: 'cvtGearbox' }[gb];
  rows.push([devType, 'gearbox', gbInput, 1]);
  const gearbox: Props = { uiName: 'Gearbox', friction: typeof d['gearbox.friction'] === 'number' ? (d['gearbox.friction'] as number) : 4, dynamicFriction: 0.0005, torqueLossCoef: typeof d['gearbox.lossCoef'] === 'number' ? (d['gearbox.lossCoef'] as number) : 0.01, 'gearboxNode:': ['tra1'] };
  if (gb === 'cvt') {
    // an inverted pair would give minGearRatio > maxGearRatio: keep low >= high
    const cvtA = d['gearbox.cvtLow'] as number, cvtB = d['gearbox.cvtHigh'] as number;
    const cvtLow = Math.max(cvtA, cvtB), cvtHigh = Math.min(cvtA, cvtB);
    vr('$cvt_low', ':1', cvtLow, 1, 6, 'CVT Lowest Ratio', 'Ratio at standstill', { stepDis: 0.01 });
    vr('$cvt_high', ':1', cvtHigh, 0.2, 2, 'CVT Highest Ratio', 'Overdrive ratio', { stepDis: 0.01 });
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
      gearbox.gearChangeTime = typeof d['gearbox.shiftTime'] === 'number' && (d['gearbox.shiftTime'] as number) > 0 ? (d['gearbox.shiftTime'] as number) : gb === 'dct' ? 0.08 : 0.25;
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
    const lock = lockSpecFromValues(d, where);
    // BeamNG only knows open / lsd / viscous / locked: Torsen and the active diffs are exported as an LSD with matching numbers
    const lsd = t === 'lsd' ? { pre: lock.preload, pow: lock.power, coast: lock.coast } : t === 'torsen' ? { pre: 10, pow: (lock.bias - 1) / (lock.bias + 1), coast: (lock.bias - 1) / (lock.bias + 1) } : t === 'ediff' ? { pre: lock.activeTorque * 0.5, pow: 0.08, coast: 0.08 } : t === 'tvec' ? { pre: lock.activeTorque * 0.3, pow: 0.35, coast: 0.2 } : undefined;
    const awd = ctx.drivetrain['awd.system'];
    if (where === 'centre' && awd === 'parttime') {
      props.diffType = 'locked';
      props.lockTorque = 10000;
    } else if (where === 'centre' && awd === 'ondemand') {
      const cap = (d['awd.coupling'] as number | undefined) ?? 700;
      props.diffType = 'lsd';
      vr('$lsdpreload_C', 'N/m', Math.round(cap * 0.5), 0, 1000, 'Pre-load Torque', 'Clutch pre-charge of the on-demand coupling', { category: 'Differentials', subCategory: sub });
      vr('$lsdlockcoef_C', '', 0.25, 0, 1, 'Power Lock Rate', 'How hard the coupling clamps under drive', { category: 'Differentials', subCategory: sub, minDis: 0, maxDis: 100 });
      vr('$lsdlockcoefrev_C', '', 0.05, 0, 1, 'Coast Lock Rate', 'How hard the coupling clamps on the overrun', { category: 'Differentials', subCategory: sub, minDis: 0, maxDis: 100 });
      Object.assign(props, { lsdPreload: '$lsdpreload_C', lsdLockCoef: '$lsdlockcoef_C', lsdRevLockCoef: '$lsdlockcoefrev_C' });
    } else if (lsd) {
      props.diffType = 'lsd';
      vr(`$lsdpreload_${suf}`, 'N/m', lsd.pre, 0, 1000, 'Pre-load Torque', 'Initial cross torque between wheels', { category: 'Differentials', subCategory: sub });
      vr(`$lsdlockcoef_${suf}`, '', lsd.pow, 0, 1, 'Power Lock Rate', 'Additional locking torque proportional to engine torque', { category: 'Differentials', subCategory: sub, minDis: 0, maxDis: 100 });
      vr(`$lsdlockcoefrev_${suf}`, '', lsd.coast, 0, 1, 'Coast Lock Rate', 'Additional locking torque proportional to engine braking', { category: 'Differentials', subCategory: sub, minDis: 0, maxDis: 100 });
      Object.assign(props, { lsdPreload: `$lsdpreload_${suf}`, lsdLockCoef: `$lsdlockcoef_${suf}`, lsdRevLockCoef: `$lsdlockcoefrev_${suf}` });
    } else if (t === 'viscous') {
      const vc2 = d[`diff.${where}.viscous`] as number;
      Object.assign(props, { viscousCoef: vc2, viscousTorque: Math.round(vc2 * 40) });
    } else if (t === 'locked') {
      props.lockTorque = 10000;
    }
    if (where === 'centre') {
      const split = awd === 'ondemand' ? (d['awd.primary'] === 'rear' ? 0.95 : 0.05) : (d['awd.rearSplit'] as number);
      vr('$difftorquesplit_C', '', split, 0, 1, 'Base Torque Split', 'Fraction of torque to the rear wheels', { category: 'Differentials', subCategory: 'Center', minDis: 0, maxDis: 100 });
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
  const localAxle: 'F' | 'R' = ctx.layout.enginePlacement === 'front' ? 'F' : 'R';
  // optional high/low range box (vanilla rangeBox) between the gearbox and the transfer case / propshaft
  const c = ctx.chassis;
  const offroad = [c['front.suspension'], c['rear.suspension']].some((t) => t === 'solid_axle_coil' || t === 'solid_axle_leaf');
  let gbOut = 'gearbox';
  if (d['transfer.lowRange'] === true && (drive === 'AWD' || offroad)) {
    vr('$rangebox_low', ':1', d['transfer.lowRatio'] as number, 2, 4, 'Low Range Ratio', 'Extra reduction in low range (high range = 1:1)', { stepDis: 0.05 });
    rows.push(['rangeBox', 'rangebox', 'gearbox', 1, { uiName: 'Range Box', gearRatios: ['$rangebox_low', 1], friction: 2, dynamicFriction: 0.0004, torqueLossCoef: 0.01, defaultVirtualInertia: 0.1 }]);
    gbOut = 'rangebox';
  }
  if (drive === 'AWD') {
    diff('centre', 'transfercase', gbOut, 1, 1);
    const rearInput = localAxle === 'R' ? 'transfercase' : 'driveshaft_R';
    const frontInput = localAxle === 'F' ? 'transfercase' : 'driveshaft_F';
    if (localAxle === 'F') rows.push(['shaft', 'driveshaft_R', 'transfercase', 1, { uiName: 'Rear Propshaft', friction: 1, electricsName: 'driveshaft_R' }]);
    else rows.push(['shaft', 'driveshaft_F', 'transfercase', 2, { uiName: 'Front Propshaft', friction: 1, electricsName: 'driveshaft_F' }]);
    diff('rear', 'differential_R', rearInput, 1, '$finaldrive');
    diff('front', 'differential_F', frontInput, localAxle === 'F' ? 2 : 1, '$finaldrive');
    shafts('F', 'differential_F');
    shafts('R', 'differential_R');
  } else if (drive === 'FWD') {
    if (localAxle !== 'F') rows.push(['shaft', 'driveshaft_F', gbOut, 1, { uiName: 'Front Propshaft', friction: 1, electricsName: 'driveshaft_F' }]);
    diff('front', 'differential_F', localAxle === 'F' ? gbOut : 'driveshaft_F', 1, '$finaldrive');
    shafts('F', 'differential_F');
  } else {
    if (localAxle !== 'R') rows.push(['shaft', 'driveshaft_R', gbOut, 1, { uiName: 'Rear Propshaft', friction: 1, electricsName: 'driveshaft_R' }]);
    diff('rear', 'differential_R', localAxle === 'R' ? gbOut : 'driveshaft_R', 1, '$finaldrive');
    shafts('R', 'differential_R');
  }
  part.data.powertrain = rows;
  part.data.variables = variables;
  void diffNodes;
  return { part, massKg: gbMass, drive, gearbox: gb };
}

/**
 * ECU features. Rev limiter: soft = BeamNG's default fuel-fade limiter, time = "timeBased" with a 0.15 s cut, hard = "timeBased"
 * with a 0.03 s cut. Launch control = vanilla `twoStepLaunch` controller (rpmLimit). Power maps = one tuning variable scaling
 * `torqueModMult`. Anti-lag has no confirmed native key and is not emitted.
 */
function applyEcu(part: Part, me: Props, variables: unknown[], spec: EngineSpec): void {
  const ecu = spec.ecu;
  if (!ecu) return;
  if (ecu.revLimiter === 'soft') me.revLimiterType = 'soft';
  else {
    me.revLimiterType = 'timeBased';
    me.revLimiterCutTime = ecu.revLimiter === 'hard' ? 0.03 : 0.15;
  }
  if (ecu.launchControlRpm > 0) {
    const rpm = Math.round(Math.min(ecu.launchControlRpm, spec.maxRPM)); // already clamped to idle + 500 .. redline by the engine model
    part.data.controller = [['fileName'], ['twoStepLaunch', { rpmLimit: rpm }]];
  }
  const maps = ecu.maps ?? [];
  if (maps.length) {
    const scales = maps.map((m) => m.torqueScale);
    const active = ecu.activeMap ? maps.find((m) => m.name === ecu.activeMap) : undefined;
    const def = (active ?? maps.find((m) => Math.abs(m.torqueScale - 1) < 1e-9) ?? maps[0]).torqueScale;
    variables.push(['$powermap', 'range', 'x', 'Engine', r3(def), r3(Math.min(...scales)), r3(Math.max(...scales)), 'Power Map', `Torque multiplier. Presets: ${maps.map((m) => `${m.name} = ${r3(m.torqueScale)}`).join(', ')}`, { stepDis: 0.01 }]);
    me.torqueModMult = [['rpm', 'torque'], [0, '$powermap'], [Math.round(spec.maxRPM + 1500), '$powermap']];
  }
}

/** Mass of the whole nitrous system on its bottle node (the engine block excludes it). */
const nitrousMass = (spec: EngineSpec): number => Math.max(1, spec.nitrous?.massKg ?? spec.nitrousMassKg ?? 3 + (spec.nitrous?.bottleKg ?? 0) * 1.65);

export interface NitrousBuild {
  /** One removable part per engine variant that has nitrous (index into the engine specs). */
  parts: { index: number; part: Part }[];
  slot: string;
}

/** Vanilla-style N2O: `nitrousOxideInjection` on mainEngine, `n2o` section, `n2oTank` bottle; own slot so it can be removed. */
export function buildNitrous(ctx: BuildCtx, specs: EngineSpec[]): NitrousBuild | null {
  const { vid, layout } = ctx;
  const idx = specs.map((s, i) => (s.nitrous ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return null;
  const slot = `${vid}_n2o`;
  const mk = (i: number, name: string): Part => {
    const n = specs[i].nitrous!;
    const part = new Part(`${vid}_n2o_${i}`, slot, { name, authors: ctx.design.meta.author || 'Coachwork', value: 400 + Math.round(n.shotKw * 4) });
    part.data.energyStorage = [['type', 'name'], ['n2oTank', 'mainBottle']];
    const cap = r3(Math.max(0.5, n.bottleKg));
    part.data.mainBottle = { capacity: cap, startingCapacity: cap };
    part.data.mainEngine = { nitrousOxideInjection: 'n2o', energyStorage: ['mainTank', 'mainBottle'] };
    part.data.n2o = { cutInRPM: Math.round(n.minRpm), minimumGear: 1, addedPower: Math.round(n.shotKw), 'purgeValves:': ['n2o'] };
    part.data.controller = [['fileName'], ['nitrousOxideInjection', {}]];
    return part;
  };
  const first = idx[0];
  const base = mk(first, `${r3(specs[first].nitrous!.bottleKg)} kg N2O system (${specs[first].nitrous!.kind.replace('_', ' ')})`);
  // bottle behind the seats, a little above the floor
  const y = layout.enginePlacement === 'rear' ? layout.frontAxleY + 0.7 : layout.rearAxleY - 0.15;
  const pos: Vec3 = [0, y, layout.floorZ + 0.3];
  const mass = nitrousMass(specs[first]);
  addNode(ctx, base, 'n2o', pos, mass, { group: `${vid}_n2o`, engineGroup: 'n2o_bottle', collision: true, selfCollision: false, frictionCoef: 0.5, nodeMaterial: '|NM_METAL' });
  for (const a of anchors(ctx.bodyNodes, pos, 4)) base.beam('n2o', a.id, { beamSpring: 801000, beamDamp: 80, beamDeform: 40000, beamStrength: 120000 });
  const parts = [{ index: first, part: base }];
  for (const i of idx.slice(1)) {
    const alt = mk(i, `${r3(specs[i].nitrous!.bottleKg)} kg N2O system (${specs[i].nitrous!.kind.replace('_', ' ')})`);
    alt.nodes.push(...base.nodes);
    alt.beams.push(...base.beams);
    parts.push({ index: i, part: alt });
  }
  return { parts, slot };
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
  part.data.mainTank = { energyType: fuel.type, fuelCapacity: r3(litres * fuel.capacityScale), startingFuelCapacity: `$=${r3(fuel.capacityScale)}*$fuel`, fuel: { '[engineGroup]:': ['fuel'] }, breakTriggerBeam: 'fuelTank' };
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
