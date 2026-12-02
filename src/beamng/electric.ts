/** Pure EV engine-slot part. Each axle is an independent electricMotor root with direct single-speed reduction. */
import type { EngineSpec } from '../core/contracts';
import type { EngineVariant } from '../core/design';
import { meshBounds, type MeshData, type Vec3 } from '../core/mesh';
import { addNode, anchors, type BuildCtx } from './ctx';
import { FLT_MAX, Part, type Props } from './jbeam';
import type { DriveType } from './params';
import type { EngineBuild } from './powertrain';
import { lockSpecFromValues } from '../analysis/drivetrain';

export function electricDrive(spec: EngineSpec, combustionDrive: DriveType): DriveType {
  return !spec.electric ? combustionDrive : spec.electric.placement === 'both' ? 'AWD' : spec.electric.placement === 'front' ? 'FWD' : 'RWD';
}

/**
 * A hybrid e-axle is its own drivetrain branch only on an axle the combustion drive does not already power
 * (a second shaft onto the same wheel is not valid in BeamNG). A motor placed on a combustion-driven axle is folded into
 * the crank torque instead, in both the export and the analysis, so the two always agree.
 */
export function separateAxleMotor(h: EngineSpec['hybrid'], combustionDrive: DriveType): 'F' | 'R' | undefined {
  if (!h || h.placement === 'crank') return undefined;
  const axle = h.placement === 'front_axle' ? 'F' : 'R';
  const driven = combustionDrive === 'AWD' || (combustionDrive === 'FWD' ? 'F' : 'R') === axle;
  return driven ? undefined : axle;
}

export function buildElectricEngine(ctx: BuildCtx, variant: EngineVariant, spec: EngineSpec, meshes: MeshData[]): EngineBuild {
  const e = spec.electric!;
  const { vid, layout } = ctx;
  const group = `${vid}_engine`;
  const part = new Part(`${vid}_engine_${variant.id}`, `${vid}_engine`, { name: variant.name, authors: ctx.design.meta.author || 'Coachwork', value: 8000 + e.batteryKWh * 100 });
  const rows: unknown[] = [['type', 'name', 'inputName', 'inputIndex']];
  const variables: unknown[] = [
    ['name', 'type', 'unit', 'category', 'default', 'min', 'max', 'title', 'description'],
    ['$battery_charge', 'range', 'kWh', 'Electric drive', e.batteryKWh, 0, e.batteryKWh, 'Battery Charge', 'Initial battery energy', { stepDis: 0.1 }],
    ['$ev_reduction', 'range', ':1', 'Electric drive', e.reductionRatio, 2, 20, 'Single Speed Reduction', 'Total motor-to-wheel ratio', { stepDis: 0.01 }],
    ['$ev_regen', 'range', '', 'Electric drive', e.regen, 0, 1, 'Regeneration Strength', 'Coast and braking regeneration', { stepDis: 0.05 }]
  ];
  const rigid: Props = { beamSpring: 1501000, beamDamp: 120, beamDeform: 250000, beamStrength: FLT_MAX };
  const nodeBox = (prefix: string, lo: Vec3, hi: Vec3, mass: number, nodeGroup: string, eg: string) => {
    const ids: string[] = [];
    for (let i = 0; i < 8; i++) {
      const p = [0, 1, 2].map(a => (i & (1 << a)) ? hi[a] : lo[a]) as Vec3;
      const id = `${prefix}${i}`;
      addNode(ctx, part, id, p, mass / 8, { group: nodeGroup, engineGroup: eg, collision: true, selfCollision: false, nodeMaterial: '|NM_METAL' });
      ids.push(id);
    }
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) part.beam(ids[i], ids[j], rigid);
      for (const a of anchors(ctx.bodyNodes, ctx.nodes.get(ids[i])!.pos, 4))
        part.beam(ids[i], a.id, { beamSpring: 801000, beamDamp: 180, beamDeform: 90000, beamStrength: 260000, ...(i === 0 ? { name: prefix } : {}) });
    }
    return ids;
  };
  const axles: ('F' | 'R')[] = e.placement === 'both' ? ['F', 'R'] : [e.placement === 'front' ? 'F' : 'R'];
  const motors = axles.map(a => `motor_${a}`);
  for (const axle of axles) {
    const motor = `motor_${axle}`, diff = `differential_${axle}`;
    // Pipeline-installed meshes encode the actual fit solution for each drive unit.
    const own = meshes.filter(m => m.name.includes(`motor_${axle}_`));
    const y = axle === 'F' ? layout.frontAxleY : layout.rearAxleY;
    const b = own.length ? meshBounds(own) : { min: [-spec.size[0] / 2, y - spec.size[1] / 2, layout.floorZ + 0.03] as Vec3, max: [spec.size[0] / 2, y + spec.size[1] / 2, layout.floorZ + 0.03 + spec.size[2]] as Vec3 };
    const ids = nodeBox(`em${axle}`, b.min, b.max, e.motorMassKg, group, 'motor_block');
    rows.push(['electricMotor', motor, 'dummy', 0]);
    part.data[motor] = {
      torque: [['rpm', 'torque'], ...e.motorTorqueCurve], maxRPM: e.motorMaxRpm,
      inertia: spec.inertia, friction: 0, dynamicFriction: 0,
      electricalEfficiency: e.electricalEfficiency, energyStorage: ['mainBattery'],
      electricsThrottleName: 'throttle', electricsThrottleFactorName: 'throttleFactor',
      // The shift controller applies the regen factor once; do not also derate its maximum torque ceiling.
      maxRegenTorque: e.motorNm, regenTorque: `$=${e.motorNm}*$ev_regen`, maximumWantedRegenTorque: e.motorNm,
      'torqueReactionNodes:': [ids[0], ids[1], ids[6]],
      engineBlock: { '[engineGroup]:': ['motor_block'] }, breakTriggerBeam: `em${axle}`,
      soundConfig: 'soundConfigMotor', uiName: `${axle === 'F' ? 'Front' : 'Rear'} Electric Motor`
    };
    // Vanilla differentials carry gearRatio; it is the complete fixed reduction, not an ICE final drive × gear.
    const where = axle === 'F' ? 'front' : 'rear';
    const type = String(ctx.drivetrain[`diff.${where}.type`] ?? 'open');
    const lock = lockSpecFromValues(ctx.drivetrain, where);
    // Keep the EV reducer on the same native BeamNG mapping as an ICE differential. BeamNG has no Torsen/e-diff/
    // torque-vectoring device names, so writing those strings directly produced an invalid diffType.
    const native = type === 'torsen' || type === 'ediff' || type === 'tvec' ? 'lsd' : type;
    const props: Props = { diffType: native, gearRatio: '$ev_reduction', friction: 2, defaultVirtualInertia: 0.1, uiName: `${where} Single-Speed Reducer / Differential` };
    if (type === 'lsd') Object.assign(props, { lsdPreload: lock.preload, lsdLockCoef: lock.power, lsdRevLockCoef: lock.coast });
    if (type === 'torsen') Object.assign(props, { lsdPreload: 10, lsdLockCoef: (lock.bias - 1) / (lock.bias + 1), lsdRevLockCoef: (lock.bias - 1) / (lock.bias + 1) });
    if (type === 'ediff') Object.assign(props, { lsdPreload: lock.activeTorque * 0.5, lsdLockCoef: 0.08, lsdRevLockCoef: 0.08 });
    if (type === 'tvec') Object.assign(props, { lsdPreload: lock.activeTorque * 0.3, lsdLockCoef: 0.35, lsdRevLockCoef: 0.2 });
    if (type === 'viscous') Object.assign(props, { viscousCoef: ctx.drivetrain[`diff.${where}.viscous`], viscousTorque: Number(ctx.drivetrain[`diff.${where}.viscous`]) * 40 });
    if (type === 'locked') props.lockTorque = 10000;
    rows.push(['differential', diff, motor, 1, props]);
    for (const [side, index] of [['L', 1], ['R', 2]] as const) {
      const w = `${axle}${side}`;
      rows.push(['shaft', `wheelaxle${w}`, diff, index, { connectedWheel: w, breakTriggerBeam: `axle_${w}`, friction: 1, electricsName: `wheelaxle${w}` }]);
    }
  }
  // Eight pack nodes spread the capacity-derived mass over the cabin floor, not over the engine assembly.
  const x = Math.min(layout.width * 0.32, 0.7);
  const y0 = Math.max(layout.frontAxleY + 0.25, layout.cabin.min[1]);
  const y1 = Math.max(y0 + 0.25, Math.min(layout.rearAxleY - 0.25, layout.cabin.max[1]));
  nodeBox('evb', [-x, y0, layout.floorZ + 0.025], [x, y1, layout.floorZ + 0.1], e.batteryMassKg, `${vid}_battery`, 'battery');
  part.data.powertrain = rows;
  part.data.variables = variables;
  part.data.energyStorage = [['type', 'name'], ['electricBattery', 'mainBattery']];
  part.data.mainBattery = {
    energyType: 'electricEnergy', batteryCapacity: e.batteryKWh, startingCapacity: '$battery_charge',
    batteryVoltage: e.batteryVoltage, battery: { '[engineGroup]:': ['battery'] }
  };
  part.data.vehicleController = { shiftLogicName: 'electricMotor', motorNames: motors, automaticModes: 'PRND', defaultRegen: '$ev_regen', brakeRegenCoef: '$ev_regen' };
  part.data.soundConfigMotor = { sampleName: 'ElectricMotor_02', mainGain: -10 };
  return { part, variantId: variant.id, group, massKg: spec.massKg };
}
