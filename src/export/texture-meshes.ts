import { meshBounds, type MeshData } from '../core/mesh';

/** Tyre-only toroidal UVs. Duplicate just the wrap seam at export, not the generator/physics geometry. */
export function textureMesh(mesh: MeshData): MeshData {
  if (mesh.material !== 'rubber_tire') return mesh;
  const side = mesh.part.endsWith('L') ? 1 : -1;
  // Derive the torus from the mesh itself: exporters also accept independently built wheel sets.
  const { min, max } = meshBounds([mesh]);
  const cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2, cz = (min[2] + max[2]) / 2;
  const radius = Math.max(max[1] - min[1], max[2] - min[2]) / 2;
  let innerRadius = radius;
  for (let i = 0; i < mesh.positions.length; i += 3)
    innerRadius = Math.min(innerRadius, Math.hypot(mesh.positions[i + 1] - cy, mesh.positions[i + 2] - cz));
  const uv: number[] = [], p = Array.from(mesh.positions), n = mesh.normals ? Array.from(mesh.normals) : undefined;
  for (let i = 0; i < p.length; i += 3) {
    const y = side * (p[i + 1] - cy), z = p[i + 2] - cz;
    uv.push((Math.atan2(z, y) / (Math.PI * 2) + 1) % 1, .5 + Math.atan2(side * (p[i] - cx), Math.hypot(y, z) - (radius + innerRadius) / 2) / (Math.PI * 2));
  }
  const copies = new Map<number, number>(), indices = mesh.indices.slice();
  for (let t = 0; t < indices.length; t += 3) {
    const tri = [mesh.indices[t], mesh.indices[t + 1], mesh.indices[t + 2]], us = tri.map(i => uv[i * 2]);
    if (Math.max(...us) - Math.min(...us) < .5) continue;
    for (let j = 0; j < 3; j++) {
      const i = tri[j];
      if (uv[i * 2] >= .5) continue;
      let copy = copies.get(i);
      if (copy === undefined) {
        copy = p.length / 3;
        p.push(...mesh.positions.subarray(i * 3, i * 3 + 3));
        if (n) n.push(...mesh.normals!.subarray(i * 3, i * 3 + 3));
        uv.push(uv[i * 2] + 1, uv[i * 2 + 1]);
        copies.set(i, copy);
      }
      indices[t + j] = copy;
    }
  }
  return { ...mesh, positions: new Float32Array(p), normals: n ? new Float32Array(n) : undefined, uvs: new Float32Array(uv), indices };
}
