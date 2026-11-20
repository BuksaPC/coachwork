/** Installed lamp emitters. Pose comes from the placed lens, not catalogue defaults. */
import type { MeshData, Vec3 } from '../core/mesh';
import { baseLightMaterial, LIGHT_MATERIALS, type LightSide } from '../parts/light-meshes';
import { v3, type BuildCtx, type NodeInfo } from './ctx';
import type { Part, Props } from './jbeam';

const ZERO = { x: 0, y: 0, z: 0 };
export const LIGHT_PROP_HEADER = ['func', 'mesh', 'idRef:', 'idX:', 'idY:', 'baseRotation', 'rotation', 'translation', 'min', 'max', 'offset', 'multiplier'];
const xyz = (v: Vec3) => ({ x: v[0], y: v[1], z: v[2] });
export const highbeamFunction = (wigwag: boolean, side?: LightSide) => wigwag && side ? `highbeam_wigwag_${side}` : 'highbeam';

/** Nearest origin, then nearby non-collinear body nodes. Globals encode the initial pose in vehicle metres/degrees;
 * BeamNG binds that pose to this node frame so it follows the body after spawn. No mass or structural beams added. */
export function lightReferences(nodes: NodeInfo[], position: Vec3): NodeInfo[] {
  const sorted = [...nodes].sort((a, b) => v3.dist(a.pos, position) - v3.dist(b.pos, position));
  const ref = sorted[0];
  if (!ref) return [];
  const x = sorted.find((n) => v3.dist(n.pos, ref.pos) > 0.05);
  if (!x) return [];
  const y = sorted.find((n) => v3.len(v3.cross(v3.sub(x.pos, ref.pos), v3.sub(n.pos, ref.pos))) > 0.005);
  return y ? [ref, x, y] : [];
}

/** Builders merge equal materials. Weld position-equivalent vertices to recover each disconnected bulb/LED. */
export function lampPositions(mesh: MeshData): Vec3[] {
  const parent = new Map<number, number>();
  const welded = new Map<string, number>();
  const root = (n: number): number => {
    let r = n;
    while (parent.get(r) !== r) r = parent.get(r)!;
    while (n !== r) { const next = parent.get(n)!; parent.set(n, r); n = next; }
    return r;
  };
  for (const i of mesh.indices) {
    if (parent.has(i)) continue;
    parent.set(i, i);
    const key = Array.from(mesh.positions.subarray(i * 3, i * 3 + 3), (v) => Math.round(v * 100000)).join(',');
    const other = welded.get(key);
    if (other !== undefined) parent.set(root(i), root(other));
    else welded.set(key, i);
  }
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b, c] = mesh.indices.subarray(t, t + 3);
    parent.set(root(b), root(a)); parent.set(root(c), root(a));
  }
  const groups = new Map<number, number[]>();
  for (const i of parent.keys()) { const r = root(i); if (!groups.has(r)) groups.set(r, []); groups.get(r)!.push(i); }
  return [...groups.values()].map((ids) => {
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const i of ids) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], mesh.positions[i * 3 + k]); max[k] = Math.max(max[k], mesh.positions[i * 3 + k]); }
    return v3.scale(v3.add(min, max), 0.5);
  });
}

export function addFixtureLights(ctx: BuildCtx, part: Part, meshes: MeshData[]): void {
  const rows = (part.data.props ?? [LIGHT_PROP_HEADER]) as unknown[][];
  for (const mesh of meshes) {
    if (!LIGHT_MATERIALS.has(mesh.material)) continue;
    const id = baseLightMaterial(mesh.material);
    for (const pos of lampPositions(mesh)) {
      const refs = lightReferences(ctx.bodyNodes, pos);
      if (refs.length !== 3) continue;
      const side: LightSide = pos[0] >= 0 ? 'L' : 'R';
      const rear = id === 'light_tail' || id === 'light_brake' || id === 'light_reverse' || (id === 'light_indicator' && pos[1] > 0);
      const emit = (func: string, range: number, brightness: number, inner: number, outer: number, color: number[], flare: string, tilt = 0) => {
        rows.push([func, 'SPOTLIGHT', ...refs.map((n) => n.id), ZERO, ZERO, ZERO, 0, 1, 0, 1, {
          baseTranslationGlobal: xyz(pos), baseRotationGlobal: { x: tilt, y: 0, z: rear ? 0 : 180 },
          lightRange: range, lightInnerAngle: inner, lightOuterAngle: outer, lightBrightness: brightness,
          lightColor: { r: color[0], g: color[1], b: color[2], a: 255 }, flareName: flare,
          flareScale: id === 'light_head' ? 0.07 : 0.04, lightCastShadows: id === 'light_head',
          ...(id === 'light_head' ? { cookieName: 'art/special/BNG_light_cookie_headlight.dds', texSize: 512 } : {})
        }]);
      };
      switch (id) {
        case 'light_head':
          emit('lowbeam', 50, 0.4, 15, 75, [255, 250, 230], 'vehicleHeadLightFlare', -1.5);
          emit(highbeamFunction(ctx.chassis['lights.wigwag'] === true, side), 80, 0.7, 15, 60, [255, 250, 230], 'vehicleHeadLightFlare');
          emit('parkinglights', 5, 0.015, 20, 100, [255, 250, 230], 'vehicleHeadLightFlare');
          break;
        case 'light_tail':
          emit('parkinglights', 6, 0.015, 20, 120, [255, 0, 0], 'vehicleBrakeLightFlare');
          emit('brakelight', 8, 0.06, 20, 120, [255, 0, 0], 'vehicleBrakeLightFlare');
          break;
        case 'light_brake': emit('brakelight', 8, 0.06, 20, 120, [255, 0, 0], 'vehicleBrakeLightFlare'); break;
        case 'light_reverse': emit('reverse', 15, 0.15, 30, 120, [255, 255, 255], 'vehicleReverseLightFlare'); break;
        case 'light_indicator': emit(`signal_${side}`, 8, 0.06, 30, 120, [255, 122, 0], 'vehicleDefaultLightflare'); break;
        case 'light_fog': emit('fog', 30, 0.3, 45, 100, [255, 245, 200], 'vehicleHeadLightFlare', -3); break;
      }
    }
  }
  if (rows.length > 1) part.data.props = rows;
}

/** signal_L/R already include the hazard flasher. Do not OR in hazard_enabled (a steady switch). */
export function buildLightGlowMap(vid: string, meshes: MeshData[], wigwag: boolean): Record<string, Props> {
  const glow: Record<string, Props> = {};
  for (const material of new Set(meshes.map((m) => m.material))) {
    if (!LIGHT_MATERIALS.has(material)) continue;
    const side = /_([LR])$/.exec(material)?.[1] as LightSide | undefined;
    const base = baseLightMaterial(material);
    const simpleFunction: Record<string, number> = {};
    switch (base) {
      case 'light_head': Object.assign(simpleFunction, { parkinglights: 0.1, lowbeam: 0.49, [highbeamFunction(wigwag, side)]: 1 }); break;
      case 'light_tail': Object.assign(simpleFunction, { parkinglights: 0.2, brakelight: 1 }); break;
      case 'light_brake': simpleFunction.brakelight = 1; break;
      case 'light_indicator': if (side) simpleFunction[`signal_${side}`] = 1; break;
      case 'light_reverse': simpleFunction.reverse = 1; break;
      case 'light_fog': simpleFunction.fog = 1; break;
    }
    if (!Object.keys(simpleFunction).length) continue;
    const name = `${vid}_${material}`;
    glow[name] = { simpleFunction, off: name, on: `${name}_on`, on_intense: `${name}_on_intense` };
  }
  return glow;
}

/** Task-facing singular brake name mapped to vanilla's ABS-aware brakelights output. Parking/position lamps
 * follow lowhighbeam on vehicles with no separate parking switch. Native wigwag values follow the lightbar input. */
export function lightElectrics(): Props {
  return { customValues: [
    ['electricsName', 'electricsFunction', 'electricsDefault'],
    ['brakelight', 'electrics.brakelights or 0', 0],
    ['parkinglights', 'electrics.lowhighbeam or 0', 0]
  ] };
}
