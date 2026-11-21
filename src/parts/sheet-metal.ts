/** Thin sheet backing and rounded hems. Exterior vertices/UVs stay unchanged. */
import { computeNormals, type MeshData, type Vec3 } from '../core/mesh';
import { add, cross, len, mul, norm, sub } from './geom';

/** Close an open, triangulated sheet, including material seams and return flanges.
 * Weld only for topology/offsets: keep the original hard normals and paint charts.
 * One backing triangle per face; only free boundaries receive a two-segment hem.
 */
export function thickenSheet(mesh: MeshData, thickness: number, simplifyBacking = false): MeshData {
  const p = mesh.positions, ids = mesh.indices;
  const sourceNormals = mesh.normals ?? computeNormals(mesh);
  const points: Vec3[] = [], sums: Vec3[] = [], welded: number[] = [];
  // Numeric hash + collision chains avoid allocating a coordinate string per
  // vertex. Compare all quantized coordinates, so hash collisions never weld
  // unrelated points (or change the deterministic first-seen vertex order).
  const lookup = new Map<number, number>(), quantized: number[] = [], links: number[] = [];
  for (let i = 0; i < p.length; i += 3) {
    const x = Math.round(p[i] * 1e7), y = Math.round(p[i + 1] * 1e7), z = Math.round(p[i + 2] * 1e7);
    const key = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
    let id = lookup.get(key);
    while (id !== undefined) {
      if (quantized[id*3] === x && quantized[id*3+1] === y && quantized[id*3+2] === z) break;
      id = links[id] < 0 ? undefined : links[id];
    }
    if (id === undefined) {
      id = points.length;
      links.push(lookup.get(key) ?? -1);
      quantized.push(x, y, z);
      lookup.set(key, id);
      points.push([p[i], p[i + 1], p[i + 2]]);
      sums.push([0, 0, 0]);
    }
    sums[id][0] += sourceNormals[i];
    sums[id][1] += sourceNormals[i + 1];
    sums[id][2] += sourceNormals[i + 2];
    welded.push(id);
  }
  const edges = new Map<number, { a: number; b: number; count: number }>();
  const triangles: number[] = [];
  const edge = (a: number, b: number) => {
    const key = a < b ? a * points.length + b : b * points.length + a;
    const existing = edges.get(key);
    if (existing) existing.count++;
    else edges.set(key, { a, b, count: 1 });
  };
  for (let i = 0; i < ids.length; i += 3) {
    const a = ids[i], b = ids[i + 1], c = ids[i + 2];
    const wa = welded[a], wb = welded[b], wc = welded[c];
    if (wa === wb || wb === wc || wc === wa) continue;
    const p0 = points[wa], p1 = points[wb], p2 = points[wc];
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    if (Math.hypot(uy*vz - uz*vy, uz*vx - ux*vz, ux*vy - uy*vx) < 1e-14) continue;
    triangles.push(a, b, c);
    edge(wa, wb); edge(wb, wc); edge(wc, wa);
  }
  // Collapsed cap cells can contain only zero-area faces; retain the original
  // inert mesh rather than emitting an invalid empty index buffer.
  if (!triangles.length) return mesh;
  const normals = sums.map(norm);
  const inner = points.map((q, i) => sub(q, mul(normals[i], thickness)));
  const boundary = [...edges.values()].filter(e => e.count === 1);
  const outward: Vec3[] = [];
  for (const { a, b } of boundary) {
    const side = norm(cross(sub(points[b], points[a]), add(normals[a], normals[b])));
    outward[a] = add(outward[a] ?? [0, 0, 0], side);
    outward[b] = add(outward[b] ?? [0, 0, 0], side);
  }
  const rolls: Vec3[] = [];
  const roll = (i: number): Vec3 => rolls[i] ?? (rolls[i] = add(sub(points[i], mul(normals[i], thickness / 2)), mul(norm(outward[i]), thickness / 2)));
  const first = p.length / 3;
  const backing = simplifyBacking ? simplifyInner(triangles, welded, points, normals, edges) : triangles;
  // Exact-size typed buffers avoid large transient JS arrays on every slider rebuild.
  const vertexCount = first * 2 + boundary.length * 8;
  const positions = new Float32Array(vertexCount * 3), ns = new Float32Array(vertexCount * 3), uv = new Float32Array(vertexCount * 2);
  const indices = new Uint32Array(triangles.length + backing.length + boundary.length * 12);
  positions.set(p); ns.set(sourceNormals);
  if (mesh.uvs) { uv.set(mesh.uvs); uv.set(mesh.uvs, first * 2); }
  indices.set(triangles);
  let indexCursor = triangles.length, vertexCursor = first * 2;
  // Backing shares weld positions across hard-normal splits.
  for (let i = 0; i < first; i++) {
    positions.set(inner[welded[i]], (first + i) * 3);
    ns[(first + i)*3] = -sourceNormals[i*3];
    ns[(first + i)*3+1] = -sourceNormals[i*3+1];
    ns[(first + i)*3+2] = -sourceNormals[i*3+2];
  }
  for (let i = 0; i < backing.length; i += 3) {
    indices[indexCursor++] = first + backing[i];
    indices[indexCursor++] = first + backing[i + 2];
    indices[indexCursor++] = first + backing[i + 1];
  }
  const face = (a: Vec3, b: Vec3, c: Vec3, d: Vec3) => {
    const start = vertexCursor, n = norm(cross(sub(b, a), sub(c, a)));
    for (const q of [a, b, c, d]) { positions.set(q, vertexCursor * 3); ns.set(n, vertexCursor * 3); vertexCursor++; }
    indices.set([start, start + 1, start + 2, start, start + 2, start + 3], indexCursor);
    indexCursor += 6;
  };
  for (const { a, b } of boundary) {
    face(points[b], points[a], roll(a), roll(b));
    face(roll(b), roll(a), inner[a], inner[b]);
  }
  return { ...mesh, positions, normals: ns, uvs: uv, indices };
}

/** Remove independent, nearly coplanar interior vertex fans from the backing only.
 * Boundaries (including material seams) stay exact, so no transition cracks.
 * This is a single bounded pass, not a general-purpose mesh decimator.
 */
function simplifyInner(triangles: number[], welded: number[], points: Vec3[], normals: Vec3[], edges: Map<number, { a: number; b: number; count: number }>): number[] {
  const fans: number[][] = points.map(() => []), representative: number[] = [];
  const locked = new Uint8Array(points.length), removed = new Uint8Array(triangles.length / 3);
  for (const e of edges.values()) if (e.count !== 2) { locked[e.a] = 1; locked[e.b] = 1; }
  for (let i = 0; i < triangles.length; i += 3) for (let k = 0; k < 3; k++) {
    const v = triangles[i + k], w = welded[v];
    fans[w].push(i); representative[w] = v;
  }
  const patches: number[] = [];
  for (let v = 0; v < points.length; v++) {
    if (locked[v] || fans[v].length < 4 || fans[v].length > 8) continue;
    const next = new Map<number, number>();
    for (const i of fans[v]) {
      const tri = [welded[triangles[i]], welded[triangles[i + 1]], welded[triangles[i + 2]]];
      const k = tri.indexOf(v);
      next.set(tri[(k + 1) % 3], tri[(k + 2) % 3]);
    }
    const start = next.keys().next().value as number;
    const ring = [start];
    let current = next.get(start);
    while (current !== undefined && current !== start && ring.length <= next.size) { ring.push(current); current = next.get(current); }
    if (current !== start || ring.length !== fans[v].length) continue;
    const n = normals[v];
    if (ring.some(q => normals[q][0]*n[0] + normals[q][1]*n[1] + normals[q][2]*n[2] < 0.995)) continue;
    const patch: number[] = [];
    for (let k = 1; k + 1 < ring.length; k++) {
      const face = cross(sub(points[ring[k]], points[start]), sub(points[ring[k + 1]], points[start]));
      if (len(face) < 1e-13 || face[0]*n[0] + face[1]*n[1] + face[2]*n[2] <= 0) break;
      patch.push(representative[start], representative[ring[k]], representative[ring[k + 1]]);
    }
    if (patch.length !== (ring.length - 2) * 3) continue;
    for (const i of fans[v]) removed[i / 3] = 1;
    for (const q of ring) locked[q] = 1;
    patches.push(...patch);
  }
  const out: number[] = [];
  for (let i = 0; i < triangles.length; i += 3) if (!removed[i / 3]) out.push(triangles[i], triangles[i + 1], triangles[i + 2]);
  return out.concat(patches);
}
