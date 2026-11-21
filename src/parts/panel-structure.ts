/** Cosmetic sheet-metal/trim assembly. Never creates new physical part IDs. */
import type { BodySurface } from '../core/contracts';
import type { PanelCut, Values } from '../core/design';
import type { MaterialId, MeshData, Vec3 } from '../core/mesh';
import { str } from '../core/params';
import type { GlassPane, Region, UV } from '../body/mesher';
import { ROW } from '../body/cage';
import { stationUV } from '../body/build';
import { MB, box, len, lerp3, mul, sub, triangulate, tube } from './geom';
import { thickenSheet } from './sheet-metal';

function sampledContour(loop: UV[], surface: BodySurface, depth: number): { uv: UV; p: Vec3 }[] {
  const at = ([u, v]: UV): Vec3 => {
    const q = surface.pointAt(u, v);
    return sub(q.position, mul(q.normal, depth));
  };
  const out: { uv: UV; p: Vec3 }[] = [];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    const count = Math.max(1, Math.ceil(len(sub(at(b), at(a))) / 0.10));
    for (let k = 0; k < count; k++) {
      const uv: UV = [a[0] + (b[0] - a[0]) * k / count, a[1] + (b[1] - a[1]) * k / count];
      const q = at(uv);
      if (!out.length || len(sub(q, out[out.length - 1].p)) > 1e-5) out.push({ uv, p: q });
    }
  }
  if (out.length > 1 && len(sub(out[0].p, out[out.length - 1].p)) < 1e-5) out.pop();
  return out;
}

function contour(loop: UV[], surface: BodySurface, depth: number): Vec3[] {
  return sampledContour(loop, surface, depth).map(q => q.p);
}

function inPane([u, v]: UV, region: Region): boolean {
  if ('fn' in region) return region.fn(u, v) < 0;
  return region.loops.some(loop => {
    let inside = false;
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const a = loop[i], b = loop[j];
      if ((a[1] > v) !== (b[1] > v) && u < (b[0] - a[0]) * (v - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  });
}

/** Separate rubber gaskets and style-selected brightwork, attached to each pane's owner. */
export function windowTrim(panes: GlassPane[], surface: BodySurface, values: Values): MeshData[] {
  const meshes: MeshData[] = [];
  const finish: MaterialId = str(values, 'details.windowSurround') === 'chrome' ? 'trim_chrome' : 'trim_black';
  for (const pane of panes) {
    if (!pane.name.startsWith('glass_') || !('loops' in pane.region)) continue;
    const seal = new MB('rubber'), surround = new MB(finish);
    for (const loop of pane.region.loops) {
      const path = contour(loop, surface, 0.003);
      if (path.length < 3) continue;
      tube(seal, path, 0.007, 5, { closed: true });
      // Slightly raised, narrower bead: rubber remains exposed on both sides.
      tube(surround, contour(loop, surface, -0.003), 0.0035, 4, { closed: true });
    }
    for (const [b, suffix] of [[seal, 'rubber_seal'], [surround, 'surround']] as const) {
      const mesh = b.build(`${pane.name}_${suffix}`, pane.part);
      if (mesh) meshes.push(mesh);
    }
  }
  return meshes;
}

/** Lower-door outline only: inner stampings must not bridge the glass opening. */
function lowerDoor(c: PanelCut): UV[] {
  const belt = stationUV().sv[ROW.belt];
  const maxV = c.side === 'R' ? 1 - belt : belt;
  let loop: UV[] = c.loop.map(([u, v]) => [u, c.side === 'R' ? Math.max(v, maxV) : Math.min(v, maxV)]);
  loop = loop.filter((q, i) => Math.hypot(q[0] - loop[(i + loop.length - 1) % loop.length][0], q[1] - loop[(i + loop.length - 1) % loop.length][1]) > 1e-6);
  return loop;
}

/** Low-poly stamped inner door skin; leave the glazed portion open. */
function doorSkin(c: PanelCut, surface: BodySurface): MeshData | null {
  let loop = lowerDoor(c);
  if (loop.length < 3) return null;
  const centre: UV = [loop.reduce((s, q) => s + q[0], 0) / loop.length, loop.reduce((s, q) => s + q[1], 0) / loop.length];
  loop = loop.map(q => [centre[0] + (q[0] - centre[0]) * 0.90, centre[1] + (q[1] - centre[1]) * 0.90]);
  const area = loop.reduce((s, q, i) => { const r = loop[(i + 1) % loop.length]; return s + q[0] * r[1] - r[0] * q[1]; }, 0);
  if (area < 0) loop.reverse();
  const b = new MB('trim_black');
  const at = (q: UV) => { const p = surface.pointAt(...q); return sub(p.position, mul(p.normal, 0.045)); };
  const tris = triangulate(loop);
  for (let i = 0; i < tris.length; i += 3) {
    const a = loop[tris[i]], c = loop[tris[i + 1]], d = loop[tris[i + 2]];
    const mid: UV = [(a[0] + c[0] + d[0]) / 3, (a[1] + c[1] + d[1]) / 3];
    // Three facets follow the actual sculpt rather than a flat door-sized polygon.
    b.face([at(d), at(c), at(mid)]); b.face([at(c), at(a), at(mid)]); b.face([at(a), at(d), at(mid)]);
  }
  const mesh = b.build(`${c.id}_inner_skin`, c.id);
  return mesh ? thickenSheet(mesh, 0.001) : null;
}

export function panelStructure(cuts: PanelCut[], removed: Set<string>, surface: BodySurface, panes: GlassPane[] = []): MeshData[] {
  const out: MeshData[] = [];
  for (const c of cuts) {
    if (c.loop.length < 3 || !['door', 'hood', 'trunk'].includes(c.kind)) continue;
    const outline = c.kind === 'door' ? lowerDoor(c) : c.loop;
    if (outline.length < 3) continue;
    const centre: UV = [outline.reduce((s, q) => s + q[0], 0) / outline.length, outline.reduce((s, q) => s + q[1], 0) / outline.length];
    const inset: UV[] = outline.map(q => [centre[0] + (q[0] - centre[0]) * 0.88, centre[1] + (q[1] - centre[1]) * 0.88]);
    if (!removed.has(c.id)) {
      const b = new MB('metal_bare');
      const samples = sampledContour(inset, surface, 0.030);
      const path = samples.map(q => q.p);
      const glazing = panes.filter(p => p.part === c.id && p.name.startsWith('glass_'));
      if (c.kind === 'trunk' && glazing.length) {
        // A liftgate frame must not become a steel bar across its rear glass.
        for (let i = 0; i < samples.length; i++) {
          const a = samples[i], d = samples[(i + 1) % samples.length];
          const mid: UV = [(a.uv[0] + d.uv[0]) / 2, (a.uv[1] + d.uv[1]) / 2];
          if (!glazing.some(p => [a.uv, mid, d.uv].some(q => inPane(q, p.region)))) tube(b, [a.p, d.p], 0.012, 4);
        }
      } else if (path.length > 2) tube(b, path, 0.012, 4, { closed: true });
      if (c.kind === 'hood' && path.length > 6) {
        // Two stamped ribs; do not bridge a hatch's glass opening.
        for (const f of [0.32, 0.68]) {
          const a = path[Math.floor(path.length * f)], d = path[Math.floor(path.length * ((f + 0.5) % 1))];
          tube(b, [a, lerp3(a, d, 0.5), d], 0.010, 4);
        }
      }
      const frame = b.build(`${c.id}_inner_frame`, c.id);
      if (frame) out.push(frame);
      if (c.kind === 'door') { const skin = doorSkin(c, surface); if (skin) out.push(skin); }
    }
    if (c.kind === 'door') {
      const shut = new MB('trim_black');
      const path = contour(c.loop, surface, 0.048);
      if (path.length > 2) tube(shut, path, 0.021, 4, { closed: true });
      const mesh = shut.build(`${c.id}_shut`, 'body');
      if (mesh) out.push(mesh);
    }
  }
  return out;
}

/** Simple body-owned engine-bay stampings; deliberately omit a floor over the engine. */
export function engineBayStructure(surface: BodySurface, openWheels: boolean): MeshData[] {
  const l = surface.layout, bay = l.engineBay;
  if (openWheels) return [];
  const out: MeshData[] = [];
  const wall = new MB('trim_black');
  const fw = l.firewallY ?? (l.enginePlacement === 'front' ? bay.max[1] : bay.min[1]);
  box(wall, [bay.min[0], fw - 0.008, bay.min[2]], [bay.max[0], fw + 0.008, bay.max[2] - 0.04]);
  out.push(wall.build('engine_bay_firewall', 'body')!);
  const axY = l.enginePlacement === 'front' ? l.frontAxleY : l.rearAxleY;
  const track = l.enginePlacement === 'front' ? l.trackFront : l.trackRear;
  const wheelW = l.enginePlacement === 'front' ? l.wheelWidthFront : l.wheelWidthRear;
  const hubZ = l.enginePlacement === 'front' ? l.hubZFront : l.hubZRear;
  for (const sign of [-1, 1]) {
    const side = sign > 0 ? 'L' : 'R', b = new MB('trim_black');
    const half = Math.max(0.10, Math.min(bay.max[0], -bay.min[0]));
    // Wheelhouse roof, not a flat wall across the wheel aperture. Keep its
    // inboard edge inside the tyre and its outer edge under the body lip.
    const radius = (l.enginePlacement === 'front' ? l.wheelRadiusFront : l.wheelRadiusRear) + 0.11;
    const innerX = Math.max(0.1, track / 2 - wheelW / 2 - 0.045);
    const outerX = Math.min(l.width / 2 - 0.02, track / 2 + wheelW / 2 + 0.04);
    const rows = Array.from({ length: 17 }, (_, k): Vec3[] => {
      const a = -0.08 + (Math.PI + 0.16) * k / 16;
      const y = axY + radius * Math.cos(a), z = hubZ + radius * Math.sin(a);
      return [[sign * innerX, y, z], [sign * Math.max(innerX + 0.02, outerX), y, z]];
    });
    b.grid(rows, { flip: sign > 0 });
    out.push(thickenSheet(b.build(`engine_bay_inner_fender_${side}`, 'body')!, 0.0012));
    const tower = new MB('metal_bare');
    const tx = sign * Math.max(0.12, Math.min(half - 0.03, track / 2 - wheelW / 2 - 0.12));
    const y = Math.max(bay.min[1] + 0.12, Math.min(bay.max[1] - 0.12, axY));
    const top = Math.min(bay.max[2] - 0.075, hubZ + 0.38), bottom = Math.min(top - 0.06, bay.min[2] + 0.08);
    const towerRows = [bottom, top - 0.035, top].map((z, i) => Array.from({ length: 10 }, (_, k): Vec3 => [tx + (i === 0 ? 0.12 : 0.085) * Math.cos(k * Math.PI / 5), y + (i === 0 ? 0.14 : 0.085) * Math.sin(k * Math.PI / 5), z]));
    tower.grid(towerRows, { closedJ: true }); tower.cap(towerRows[0], true); tower.cap(towerRows[2]);
    out.push(tower.build(`engine_bay_strut_tower_${side}`, 'body')!);
  }
  return out;
}
