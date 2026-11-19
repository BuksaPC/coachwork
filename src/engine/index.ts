/**
 * STUB — replaced by the engine module. Public API (keep these names and signatures):
 *   engineParamDefs, ENGINE_PRESETS, simulateEngine(values), buildEngineMeshes(values, spec)
 * Sound preview lives in src/engine/sound.ts: createEngineSound(ctx, spec, values).
 */
import type { EngineSpec } from '../core/contracts';
import type { Values } from '../core/design';
import type { MeshData } from '../core/mesh';
import type { ParamDef } from '../core/params';
import { box } from '../core/shapes';

export const engineParamDefs: ParamDef[] = [
  { kind: 'number', id: 'size.bore', label: 'Bore', group: 'Size', min: 0.04, max: 0.16, step: 0.0005, default: 0.086, unit: 'mm', displayScale: 1000 }
];

export const ENGINE_PRESETS: { id: string; label: string; values: Values }[] = [];

export function simulateEngine(_values: Values): EngineSpec {
  const torqueCurve: [number, number][] = [0, 1000, 2000, 3000, 4000, 5000, 6000, 7000].map((rpm) => [rpm, rpm === 0 ? 0 : 250]);
  return {
    torqueCurve,
    powerCurve: torqueCurve.map(([rpm, nm]) => [rpm, (nm * rpm) / 9549]),
    peakTorque: { rpm: 4000, nm: 250 },
    peakPower: { rpm: 7000, kw: 183 },
    displacementL: 2.0,
    cylinders: 4,
    idleRPM: 800,
    maxRPM: 7000,
    redlineRPM: 6800,
    inertia: 0.12,
    friction: 12,
    dynamicFriction: 0.02,
    engineBrakeTorque: 30,
    fuel: 'gasoline',
    bsfcMin: 250,
    massKg: 140,
    size: [0.6, 0.6, 0.65],
    thermal: { blockMassKg: 40, coolantLitres: 6, oilLitres: 4.5, radiatorArea: 0.25 },
    reliability: 80,
    firingOrder: [1, 3, 4, 2],
    firingIntervalsDeg: [180, 180, 180, 180],
    warnings: ['Engine module not built yet (stub)']
  };
}

export function buildEngineMeshes(_values: Values, spec: EngineSpec): MeshData[] {
  const [sx, sy, sz] = spec.size;
  return [box('engine_block', 'engine', 'engine_block', [-sx / 2, -sy / 2, 0], [sx / 2, sy / 2, sz])];
}
