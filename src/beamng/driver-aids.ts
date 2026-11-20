/** Vanilla legacy ESC controller includes both yaw stability and traction control. */
import type { ParamDef } from '../core/params';
import type { BuildCtx } from './ctx';
import type { Part, Props } from './jbeam';

export const driverAidParamDefs: ParamDef[] = [
  { kind: 'boolean', id: 'esc.enabled', label: 'Electronic stability control', group: 'Driver aids', default: true },
  { kind: 'number', id: 'esc.strength', label: 'ESC intervention strength', group: 'Driver aids', default: 1, min: 0, max: 2, step: 0.05, unit: '×', visible: v => v['esc.enabled'] !== false },
  { kind: 'number', id: 'esc.threshold', label: 'ESC yaw threshold', group: 'Driver aids', default: 0.2, min: 0.02, max: 1, step: 0.01, unit: 'rad/s', visible: v => v['esc.enabled'] !== false },
  { kind: 'boolean', id: 'tcs.enabled', label: 'Traction control', group: 'Driver aids', default: true },
  { kind: 'number', id: 'tcs.strength', label: 'TCS intervention strength', group: 'Driver aids', default: 1, min: 0, max: 2, step: 0.05, unit: '×', visible: v => v['tcs.enabled'] !== false },
  { kind: 'number', id: 'tcs.slipThreshold', label: 'TCS slip threshold', group: 'Driver aids', default: 0.1, min: 0.01, max: 1, step: 0.01, visible: v => v['tcs.enabled'] !== false }
];

export function addDriverAids(ctx: BuildCtx, main: Part): void {
  const v = ctx.chassis;
  const variables = main.data.variables as unknown[];
  const add = (id: string, def: unknown, min: number, max: number, title: string, step: number) => variables.push([id, 'range', '', 'Driver aids', def, min, max, title, title.endsWith('Enabled') ? '0 disables this aid; 1 enables it' : title, { stepDis: step }]);
  add('$esc_enabled', v['esc.enabled'] ? 1 : 0, 0, 1, 'ESC Enabled', 1);
  add('$tcs_enabled', v['tcs.enabled'] ? 1 : 0, 0, 1, 'TCS Enabled', 1);
  add('$esc_strength', v['esc.strength'], 0, 2, 'ESC Strength', 0.05);
  add('$esc_threshold', v['esc.threshold'], 0.02, 1, 'ESC Yaw Threshold', 0.01);
  add('$tcs_strength', v['tcs.strength'], 0, 2, 'TCS Strength', 0.05);
  add('$tcs_slip', v['tcs.slipThreshold'], 0.01, 1, 'TCS Slip Threshold', 0.01);
  (main.data.controller as unknown[]).push(['esc', {}]);
  // Range variables are numeric, while Lua treats even 0 as truthy. Select a native configuration
  // by index so escEnabled stays a real boolean and either aid can be switched independently.
  const configurations: Record<string, Props> = {};
  for (const [esc, tcs, name, order] of [
    [false, false, 'ESC and TCS off', 10],
    [false, true, 'Traction control only', 20],
    [true, false, 'Stability control only', 30],
    [true, true, 'ESC and TCS', 40]
  ] as const) {
    configurations[name] = {
      escEnabled: esc, escConfigurationEnabled: true, order, activeColor: esc || tcs ? '98FB00' : 'AA3939',
      maxSideAcceleration: 10, characteristicSpeed: -1,
      brakeForceMultiplier: esc ? '$esc_strength' : 0, escThreshold: '$esc_threshold',
      proportionalFactor: esc ? '$=0.95*$esc_strength' : 0, integralFactor: esc ? '$=2*$esc_strength' : 0, maxIntegralPart: 2,
      skewStiffnessFront: 128000, skewStiffnessRear: 114000, desiredYawRateSmoothing: 570,
      escThrottleReduceCoef: esc ? '$=0.3*$esc_strength' : 0,
      slipThreshold: '$tcs_slip', minThrottleFactor: tcs ? '$=1-0.95*min(1,$tcs_strength)' : 1,
      maxBrakingFactor: tcs ? '$=0.85*min(1,$tcs_strength)' : 0,
      throttleProportionalFactor: tcs ? '$=3.5*$tcs_strength' : 0,
      // Positive integral gain avoids divide-by-zero in the vanilla anti-windup limit when TCS is disabled.
      throttleIntegralFactor: 5, brakingProportionalFactor: tcs ? '$=2*$tcs_strength' : 0,
      brakingIntegralFactor: tcs ? '$tcs_strength' : 0, brakeThrottleSwitchThreshold: 20,
      ...(!esc ? { overrideESCPulse: 1 } : {}), ...(!tcs ? { overrideTCSPulse: 1 } : {})
    };
  }
  main.data.esc = {
    actionedWheels: ['FL', 'FR', 'RR', 'RL'], isDebugMode: 0,
    defaultConfig: '$=1+$tcs_enabled+2*$esc_enabled', configurations
  };
}
