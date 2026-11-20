import type { BodySurface, CarLayout, EngineSpec } from '../core/contracts';
import type { MeshData } from '../core/mesh';
import type { EngineFit } from '../core/pipeline';

type Placer = (meshes: MeshData[], layout: CarLayout, spec: EngineSpec, transverse: boolean, prefix: string, surface?: BodySurface) => { meshes: MeshData[]; fit: EngineFit };

/** Use the existing fit solver for each compact axle drive unit, never for the floor pack. */
export function installElectricMotors(place: Placer, meshes: MeshData[], layout: CarLayout, spec: EngineSpec, prefix: string, surface?: BodySurface) {
  const e = spec.electric!;
  const axles = e.placement === 'both' ? ['F', 'R'] : [e.placement === 'front' ? 'F' : 'R'];
  const units = axles.map(axle => {
    const front = axle === 'F';
    const y = front ? layout.frontAxleY : layout.rearAxleY;
    const z = Math.max(layout.floorZ + 0.03, 0.12);
    const bay = { min: [-layout.width * 0.35, y - 0.45, z] as [number, number, number], max: [layout.width * 0.35, y + 0.45, z + 0.6] as [number, number, number] };
    return place(meshes, { ...layout, engineBay: bay, enginePlacement: front ? 'front' : 'rear', firewallY: front ? layout.cabin.min[1] : layout.cabin.max[1] }, { ...spec, electric: undefined }, false, `${prefix}motor_${axle}_`, surface);
  });
  const worst = units.reduce((a, b) => b.fit.over.reduce((s, v) => s + v, 0) > a.fit.over.reduce((s, v) => s + v, 0) ? b : a);
  return { meshes: units.flatMap(u => u.meshes), fit: { ...worst.fit, fits: units.every(u => u.fit.fits) } };
}
