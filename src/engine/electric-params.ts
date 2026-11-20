import type { ParamDef } from '../core/params';

const defs: ParamDef[] = [
  { kind: 'choice', id: 'electric.motorCount', label: 'Motor count', group: 'Electric drive', default: '1', options: [{ value: '1', label: 'One motor' }, { value: '2', label: 'Two motors (AWD)' }] },
  { kind: 'choice', id: 'electric.placement', label: 'Driven axle', group: 'Electric drive', default: 'rear', options: [{ value: 'front', label: 'Front (FWD)' }, { value: 'rear', label: 'Rear (RWD)' }], visible: v => v['electric.motorCount'] !== '2' },
  { kind: 'number', id: 'electric.power', label: 'Power per motor', group: 'Electric drive', default: 160, min: 10, max: 1000, step: 1, unit: 'kW' },
  { kind: 'number', id: 'electric.torque', label: 'Torque per motor', group: 'Electric drive', default: 350, min: 20, max: 2000, step: 5, unit: 'Nm' },
  { kind: 'number', id: 'electric.maxRpm', label: 'Motor maximum speed', group: 'Electric drive', default: 16000, min: 2000, max: 30000, step: 100, unit: 'rpm' },
  { kind: 'choice', id: 'electric.motorType', label: 'Motor technology', group: 'Electric drive', default: 'pmsm', options: [{ value: 'pmsm', label: 'Permanent-magnet synchronous (PMSM)' }, { value: 'induction', label: 'Induction (asynchronous)' }] },
  { kind: 'number', id: 'electric.reduction', label: 'Single-speed reduction', group: 'Electric drive', default: 9, min: 2, max: 20, step: 0.01, unit: ':1', help: 'Total motor-to-wheel ratio, including the axle final drive. Replaces combustion gearbox settings.' },
  { kind: 'number', id: 'electric.regen', label: 'Regeneration strength', group: 'Electric drive', default: 0.6, min: 0, max: 1, step: 0.05, unit: '%', displayScale: 100 },
  { kind: 'number', id: 'electric.battery', label: 'Battery capacity', group: 'Traction battery', default: 72.6, min: 5, max: 200, step: 0.1, unit: 'kWh' },
  { kind: 'number', id: 'electric.voltage', label: 'Pack voltage', group: 'Traction battery', default: 400, min: 100, max: 1000, step: 1, unit: 'V' },
  { kind: 'choice', id: 'electric.chemistry', label: 'Battery chemistry', group: 'Traction battery', default: 'nmc', options: [{ value: 'nmc', label: 'Lithium NMC' }, { value: 'lfp', label: 'Lithium iron phosphate (LFP)' }] }
];
export const electricParamDefs: ParamDef[] = defs.map(d => ({ ...d, visible: v => v.type === 'electric' && (!d.visible || d.visible(v)) }));
