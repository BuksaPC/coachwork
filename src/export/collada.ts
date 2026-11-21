import type { Values } from '../core/design';
import { computeNormals, type MaterialId, type MeshData } from '../core/mesh';
import { materialLook } from '../parts';
import { LIGHT_MATERIALS, materialName, num, xmlEscape } from './names';

export interface ColladaOptions {
  /** Torque static-shape hierarchy; mesh names must end in _L<pixel size>. Not for vehicle flexbodies. */
  lodHierarchy?: boolean;
  partPaint?: import('../core/design').CarDesign['partPaint'];
  /** Prefix for material symbols (the vehicle id), so materials are unique across mods. */
  materialPrefix: string;
  /** Paint values used for the preview colours inside the Collada effects (BeamNG ignores them; Blender shows them). */
  paint?: Values;
}

const CHUNK = 3000;

/** Streams a typed array of `stride`-tuples into text lines, joined once (no quadratic string concatenation). */
function floatsText(a: ArrayLike<number>, scale: number, fallbackLength = 0): string {
  const n = a.length || fallbackLength;
  const parts: string[] = [];
  for (let i = 0; i < n; i += CHUNK) {
    const end = Math.min(n, i + CHUNK);
    const row: string[] = new Array(end - i);
    for (let k = i; k < end; k++) row[k - i] = a.length ? num(a[k], scale) : '0';
    parts.push(row.join(' '));
  }
  return parts.join(' ');
}

function indicesText(idx: Uint32Array): string {
  const parts: string[] = [];
  for (let i = 0; i < idx.length; i += CHUNK) {
    const end = Math.min(idx.length, i + CHUNK);
    parts.push(Array.prototype.join.call(idx.subarray(i, end), ' '));
  }
  return parts.join(' ');
}

function geometry(m: MeshData, mat: string): string {
  const id = xmlEscape(m.name);
  const nv = m.positions.length / 3;
  const normals = m.normals ?? computeNormals(m);
  const nt = m.indices.length / 3;
  // One shared index per vertex (positions, normals, uvs all share the vertex index): single offset.
  return (
    `<geometry id="${id}-mesh" name="${id}"><mesh>` +
    `<source id="${id}-pos"><float_array id="${id}-pos-array" count="${nv * 3}">${floatsText(m.positions, 100000)}</float_array>` +
    `<technique_common><accessor source="#${id}-pos-array" count="${nv}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>` +
    `<source id="${id}-nor"><float_array id="${id}-nor-array" count="${nv * 3}">${floatsText(normals, 100000)}</float_array>` +
    `<technique_common><accessor source="#${id}-nor-array" count="${nv}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>` +
    `<source id="${id}-uv"><float_array id="${id}-uv-array" count="${nv * 2}">${floatsText(m.uvs ?? [], 100000, nv * 2)}</float_array>` +
    `<technique_common><accessor source="#${id}-uv-array" count="${nv}" stride="2"><param name="S" type="float"/><param name="T" type="float"/></accessor></technique_common></source>` +
    `<vertices id="${id}-vtx"><input semantic="POSITION" source="#${id}-pos"/></vertices>` +
    `<triangles material="${xmlEscape(mat)}" count="${nt}">` +
    `<input semantic="VERTEX" source="#${id}-vtx" offset="0"/><input semantic="NORMAL" source="#${id}-nor" offset="0"/><input semantic="TEXCOORD" source="#${id}-uv" offset="0" set="0"/>` +
    `<p>${indicesText(m.indices)}</p></triangles></mesh></geometry>`
  );
}

/** COLLADA 1.4.1, Z_UP, metres. One geometry + one visual-scene node per mesh, both named exactly as the mesh. */
export function writeCollada(meshes: MeshData[], opts: ColladaOptions): string {
  const seen = new Set<string>();
  for (const m of meshes) {
    if (seen.has(m.name)) throw new Error(`Collada export: duplicate mesh name "${m.name}"`);
    seen.add(m.name);
  }
  const used = [...new Set(meshes.map((m) => m.material))].sort();
  const paint = opts.paint ?? {};
  const out: string[] = [];
  out.push(
    '<?xml version="1.0" encoding="utf-8"?>\n<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">' +
      '<asset><contributor><authoring_tool>Coachwork</authoring_tool></contributor><unit name="meter" meter="1"/><up_axis>Z_UP</up_axis></asset>'
  );
  out.push('<library_effects>');
  for (const id of used) {
    const mn = xmlEscape(materialName(opts.materialPrefix, id));
    const look = materialLook(id, paint, opts.partPaint);
    const c = look.color;
    const spec = 0.2 + 0.8 * look.metalness;
    out.push(
      `<effect id="${mn}-effect"><profile_COMMON><technique sid="common"><phong>` +
        `<diffuse><color>${num(c[0])} ${num(c[1])} ${num(c[2])} ${num(look.opacity)}</color></diffuse>` +
        `<specular><color>${num(spec)} ${num(spec)} ${num(spec)} 1</color></specular><shininess><float>${num(Math.max(1, (1 - look.roughness) * 128))}</float></shininess>` +
        (look.opacity < 1 ? `<transparency><float>${num(look.opacity)}</float></transparency>` : '') +
        `</phong></technique></profile_COMMON></effect>`
    );
  }
  out.push('</library_effects><library_materials>');
  for (const id of used) {
    const mn = xmlEscape(materialName(opts.materialPrefix, id));
    out.push(`<material id="${mn}-material" name="${mn}"><instance_effect url="#${mn}-effect"/></material>`);
  }
  out.push('</library_materials><library_geometries>');
  for (const m of meshes) out.push(geometry(m, materialName(opts.materialPrefix, m.material)));
  out.push('</library_geometries><library_visual_scenes><visual_scene id="Scene" name="Scene">');
  if (opts.lodHierarchy) out.push('<node id="base00" name="base00"><node id="start01" name="start01">');
  for (const m of meshes) {
    const id = xmlEscape(m.name);
    const mn = xmlEscape(materialName(opts.materialPrefix, m.material));
    out.push(
      `<node id="${id}" name="${id}" type="NODE"><matrix sid="transform">1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1</matrix>` +
        `<instance_geometry url="#${id}-mesh"><bind_material><technique_common><instance_material symbol="${mn}" target="#${mn}-material"/></technique_common></bind_material></instance_geometry></node>`
    );
  }
  if (opts.lodHierarchy) out.push('</node></node>');
  out.push('</visual_scene></library_visual_scenes><scene><instance_visual_scene url="#Scene"/></scene></COLLADA>\n');
  return out.join('\n');
}

export type { MaterialId };
export { LIGHT_MATERIALS };
