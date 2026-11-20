import type { EngineSpec } from '../core/contracts';
import type { MeshData } from '../core/mesh';
import { Kit } from './geo';

/** One axle drive unit: cylindrical motor, offset reducer, finned inverter and HV leads. No battery in the bay. */
export function electricMotorMeshes(spec: EngineSpec): MeshData[] {
  const k = new Kit('engine');
  const [w, l, h] = spec.size;
  k.cyl('motor', 'metal_bare', [-w * 0.5, 0, h * 0.35], [w * 0.27, 0, h * 0.35], h * 0.35, h * 0.35, 32);
  k.cyl('reducer', 'engine_cover', [w * 0.25, l * 0.12, h * 0.32], [w * 0.5, l * 0.12, h * 0.32], h * 0.32, h * 0.32, 24);
  k.box('inverter', 'metal_bare', [-w * 0.4, -l * 0.5, h * 0.7], [w * 0.4, l * 0.5, h]);
  for (let i = 0; i < 12; i++) {
    const x = w * (-0.38 + i * 0.068);
    k.box('cooling_fins', 'engine_cover', [x, -l * 0.45, h * 0.68], [x + w * 0.014, l * 0.45, h * 0.8]);
  }
  for (const s of [-1, 1]) k.tube('hv_cable', 'light_indicator', [[s * w * 0.2, -l * 0.4, h * 0.78], [s * w * 0.2, -l * 0.45, h * 0.5], [s * w * 0.25, -l * 0.3, h * 0.4]], w * 0.018, 8);
  return k.finish();
}
