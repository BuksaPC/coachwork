import type { CarDesign, Values } from '../core/design';
import { computeNormals, type MeshData } from '../core/mesh';
import { materialLook } from '../parts';
import { num } from './names';

/**
 * Wavefront OBJ + MTL for Blender. Coordinates are written unchanged: BeamNG space (+Z up, car faces -Y, metres).
 * Blender's OBJ importer defaults to Forward=-Z, Up=Y; in the import dialog set Forward = Y and Up = Z (or rotate 90 deg
 * about X afterwards) to keep the car upright. One `o` object + `g` group per mesh; material per MaterialId.
 */
export function writeObj(meshes: MeshData[], paint: Values = {}, mtlName = 'coachwork.mtl', design?: CarDesign): { obj: string; mtl: string } {
  const lines: string[] = ['# Coachwork OBJ export. Z-up, metres, car faces -Y. Blender import: Forward = Y, Up = Z.', `mtllib ${mtlName}`];
  let vo = 1;
  for (const m of meshes) {
    const nv = m.positions.length / 3;
    const n = m.normals ?? computeNormals(m);
    lines.push(`o ${m.name}`, `g ${m.name}`, `usemtl ${m.material}`);
    for (let i = 0; i < nv; i++) lines.push(`v ${num(m.positions[i * 3], 1e6)} ${num(m.positions[i * 3 + 1], 1e6)} ${num(m.positions[i * 3 + 2], 1e6)}`);
    for (let i = 0; i < nv; i++) lines.push(`vn ${num(n[i * 3])} ${num(n[i * 3 + 1])} ${num(n[i * 3 + 2])}`);
    const uv = m.uvs;
    for (let i = 0; i < nv; i++) lines.push(`vt ${uv ? num(uv[i * 2]) : '0'} ${uv ? num(uv[i * 2 + 1]) : '0'}`);
    const idx = m.indices;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t] + vo,
        b = idx[t + 1] + vo,
        c = idx[t + 2] + vo;
      lines.push(`f ${a}/${a}/${a} ${b}/${b}/${b} ${c}/${c}/${c}`);
    }
    vo += nv;
  }
  const mtl: string[] = ['# Coachwork materials'];
  for (const id of [...new Set(meshes.map((m) => m.material))].sort()) {
    const l = materialLook(id, paint, design?.partPaint);
    mtl.push(`newmtl ${id}`, `Kd ${num(l.color[0])} ${num(l.color[1])} ${num(l.color[2])}`, `Ks ${num(0.2 + 0.8 * l.metalness)} ${num(0.2 + 0.8 * l.metalness)} ${num(0.2 + 0.8 * l.metalness)}`, `Ns ${num((1 - l.roughness) * 128)}`, `d ${num(l.opacity)}`);
    if (l.emissive) mtl.push(`Ke ${num(l.emissive[0])} ${num(l.emissive[1])} ${num(l.emissive[2])}`);
    if(design?.artwork?.layers.length && meshes.some(m=>m.material===id&&m.paintChart))mtl.push('Kd 1 1 1', 'map_Kd paint.color.png');
    mtl.push('illum 2', '');
  }
  return { obj: lines.join('\n') + '\n', mtl: mtl.join('\n') + '\n' };
}
