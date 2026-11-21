/** Underbody visuals share the fuel/gearbox hardpoints used by the JBeam generators. */
import type { CarLayout, EngineSpec, TireSpec } from '../core/contracts';
import type { CarDesign } from '../core/design';
import { meshBounds, type MeshData, type Vec3 } from '../core/mesh';
import { MB, bar, boxC, tube } from '../parts/geom';
import { makeCtx, v3 } from './ctx';
import { buildAxle } from './chassis';
import { buildFuelTank, buildTransmission } from './powertrain';

/** Shared ICE accessories. Kept out of engine meshes so they never enlarge the engine placement bounds. */
export function buildAccessoryMeshes(design: CarDesign, layout: CarLayout, tires: { front: TireSpec; rear: TireSpec }, spec: EngineSpec | undefined, engineMeshes: MeshData[], fixtures: MeshData[]): MeshData[] {
  if (!spec || spec.electric) return [];
  const ctx = makeCtx(design, layout, tires, [spec]);
  const front = buildAxle(ctx, 'F', ctx.drivetrain.drive !== 'RWD');
  const rear = buildAxle(ctx, 'R', ctx.drivetrain.drive !== 'FWD');
  buildTransmission(ctx, spec, { F: front.diffNode, R: rear.diffNode }, engineMeshes);
  buildFuelTank(ctx, spec);
  const out: MeshData[] = [];
  const corners = ['ft1', 'ft2', 'ft3', 'ft4', 'ft5'].map(id => ctx.nodes.get(id)!.pos);
  const centre = [0, 1, 2].map(k => (Math.min(...corners.map(p => p[k])) + Math.max(...corners.map(p => p[k]))) / 2) as Vec3;
  // Capacity changes tank depth, bounded by its physical cage rather than a body-style-specific box.
  const depth = Math.min(0.2, Math.max(0.08, Number(ctx.chassis['fuel.tankLitres']) / 1000 / (0.5 * 0.3)));
  const mb = new MB('trim_black');
  boxC(mb, centre, [0.5, 0.3, depth]);
  out.push(mb.build('underbody_fuel_tank', 'fueltank')!);
  const straps = new MB('metal_bare');
  for (const x of [-0.18, 0.18]) boxC(straps, [x, centre[1], centre[2] - depth / 2 - 0.004], [0.025, 0.32, 0.008]);
  out.push(straps.build('underbody_tank_straps', 'fueltank')!);

  const gearbox = ctx.nodes.get('tra1')!.pos;
  for (const ax of [front, rear]) if (ax.diffNode) {
    const shaft = new MB('metal_bare');
    bar(shaft, gearbox, ctx.nodes.get(ax.diffNode)!.pos, 0.025, 10);
    out.push(shaft.build(`underbody_driveshaft_${ax.axle}`, `driveshaft_${ax.axle}`)!);
  }

  const engine = meshBounds(engineMeshes);
  const z = Math.max(0.12, layout.floorZ - 0.055);
  const start: Vec3 = [engine.max[0] * 0.65, (engine.min[1] + engine.max[1]) / 2, Math.max(z, engine.min[2] + 0.06)];
  // Use the actual placed inlet ring (lowest local-Z ring) of each tip, including mirrored/rotated tips.
  // Longest id first avoids confusing an instance named `tip` with one named `tip_extra`.
  const instances = design.fixtures.filter(f => f.type === 'exhaust_tip').sort((a,b) => b.id.length-a.id.length);
  const tips = fixtures.filter(m => instances.some(f => m.name.startsWith(`fx_${f.id}_`)) && m.material === 'exhaust');
  const ends: {pos: Vec3; direction: Vec3}[] = [];
  for (const mesh of tips) {
    const fixture = instances.find(f => mesh.name.startsWith(`fx_${f.id}_`))!;
    const side = fixture.values.style === 'side', quad = fixture.values.style === 'quad';
    // fixtures-details.tip emits five rings of 28 vertices; the side pipe emits rings of 12.
    const count = side ? 12 : 28;
    const ringCentre = (offset: number): Vec3 => {
      const c: Vec3 = [0,0,0];
      for (let j=0;j<count;j++) for (let k=0;k<3;k++) c[k] += mesh.positions[(offset+j)*3+k] / count;
      return c;
    };
    for (let tip=0;tip<(quad ? 4 : 1);tip++) {
      const offset = tip * 5 * count;
      const pos = ringCentre(offset);
      ends.push({pos, direction:v3.norm(v3.sub(ringCentre(offset+count),pos))});
    }
  }
  // No tip fixture: end the pipe tucked under the rear bumper, inside the rounded plan corners.
  if (!ends.length) ends.push({pos:[layout.width * 0.2, layout.length / 2 - 0.2, z], direction:[0,1,0]});
  ends.forEach(({pos:end, direction},i) => {
    const pipe = new MB('exhaust');
    // Pass outside the tank, then rise to the installed outlet. Side pipes use the same routing rule.
    const x = Math.sign(end[0] || 1) * Math.min(layout.width * 0.3, 0.42);
    const midY = Math.max(layout.frontAxleY + 0.3, Math.min(end[1] - 0.15, centre[1]));
    tube(pipe, [start, [x,start[1]+0.12,z], [x,midY,z], v3.sub(end,v3.scale(direction,0.12)), end], 0.022, 10, {caps:false});
    boxC(pipe, [x,(start[1]+midY)/2,z], [0.11,0.27,0.08]);
    out.push(pipe.build(`underbody_exhaust_${i}`, 'exhaust')!);
  });
  return out;
}
