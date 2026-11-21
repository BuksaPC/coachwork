/**
 * Plain triangle meshes shared by every generator, the viewport and the exporters. No three.js types here so the
 * generators run in Node tests and Web Workers.
 *
 * COORDINATES (all modules, metres): BeamNG's vehicle convention.
 *   +Z up, ground plane z = 0.
 *   The car faces -Y (front of the car is at negative y). y = 0 is the middle of the wheelbase.
 *   X is lateral, x = 0 is the centreline. +X is the car's LEFT side (driver's left when facing forward) —
 *   matches BeamNG, where nodes named *l have positive x. The beamng module verifies this against real vehicles.
 * Triangles wind counter-clockwise seen from outside (right-handed, normals point out).
 */
export type Vec3 = [number, number, number];

/** Material slots. Paint/trim colours are resolved at export from the design's paint settings. */
export type MaterialId =
  | `paintpart_${string}`
  | `paintpart2_${string}`
  | 'paint' // main body colour
  | 'paint2' // secondary / two-tone colour
  | 'trim_chrome'
  | 'trim_black' // black plastic / satin trim
  | 'carbon'
  | 'glass'
  | 'glass_tinted'
  | 'glass_optical' // legacy fixture lens, no cabin ceramic frit
  | 'glass_tinted_optical' // instrument/smoked cover, no cabin ceramic frit
  | 'glass_clear' // optically clear housing cover, independent of cabin privacy tint
  | 'light_head' // headlight lens (emissive when lights on)
  | 'light_tail' // red tail lens
  | 'light_indicator' // amber
  | 'light_reverse'
  | 'light_fog'
  | 'light_brake'
  | `light_${'head' | 'tail' | 'indicator'}_${'L' | 'R'}`
  | 'rubber_tire' // tyre-only cylindrical UVs/detail, distinct from window seals
  | 'rubber' // seals
  | 'rim' // wheel rim
  | 'brake_disc'
  | 'brake_caliper'
  | 'engine_block'
  | 'engine_head'
  | 'engine_cover'
  | 'metal_bare'
  | 'exhaust' // heat-tinted steel
  | 'interior' // dash, panels
  | 'interior_seat'
  | 'plate'
  | 'grille_mesh';

export interface MeshData {
  /** Unique within an exported car; becomes the Collada geometry name and the BeamNG flexbody mesh name. */
  name: string;
  material: MaterialId;
  positions: Float32Array; // xyz per vertex
  normals?: Float32Array; // xyz per vertex; computed if absent
  uvs?: Float32Array; // uv per vertex
  indices: Uint32Array; // 3 per triangle
  /**
   * Which physical part this mesh deforms with / belongs to, e.g. 'body', 'hood', 'door_FL', 'wheel_FR',
   * 'engine'. The beamng module maps each part to a node group.
   */
  part: string;
  /** Editable paint chart/override key; physical part stays unchanged. */
  paintTarget?: string;
  /** Atlas rectangle: min U/V, width/height. Artwork is stored in local 0..1 chart coordinates. */
  paintChart?: [number, number, number, number];
  /**
   * Set on animated interior meshes (steering wheel, gauge needles). The mesh is stored in vehicle coordinates here (so
   * the viewport shows it in place) and is moved into a local frame at export (origin = `origin`, rotated about X by
   * `pitch`), because BeamNG props rotate a mesh about its own origin. A `props` row is written for it.
   */
  prop?: PropAnim;
}

export interface PropAnim {
  func: 'steering' | 'speedo' | 'tacho' | 'fuel' | 'temp';
  /** Pivot (hub / dial centre) in vehicle coordinates. */
  origin: Vec3;
  /** Local +Z points toward the driver, tilted by this angle (rad) about X: local z = (0, -sin p, cos p). */
  pitch: number;
  /** Gauges: needle travel in degrees (clockwise seen by the driver). */
  sweepDeg?: number;
}

/** Vehicle coordinates -> prop-local frame (inverse of translate(origin) * rotX(pitch)); null when not a prop mesh. */
export function localizeProp(m: MeshData): MeshData {
  const a = m.prop;
  if (!a) return m;
  const c = Math.cos(a.pitch),
    s = Math.sin(a.pitch);
  const conv = (src: Float32Array, move: boolean): Float32Array => {
    const out = new Float32Array(src.length);
    for (let i = 0; i < src.length; i += 3) {
      const x = src[i] - (move ? a.origin[0] : 0),
        y = src[i + 1] - (move ? a.origin[1] : 0),
        z = src[i + 2] - (move ? a.origin[2] : 0);
      out[i] = x;
      out[i + 1] = y * c + z * s;
      out[i + 2] = -y * s + z * c;
    }
    return out;
  };
  return { ...m, positions: conv(m.positions, true), normals: m.normals ? conv(m.normals, false) : undefined };
}

export function computeNormals(mesh: MeshData): Float32Array {
  const p = mesh.positions;
  const n = new Float32Array(p.length);
  const idx = mesh.indices;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3,
      b = idx[i + 1] * 3,
      c = idx[i + 2] * 3;
    const ux = p[b] - p[a],
      uy = p[b + 1] - p[a + 1],
      uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a],
      vy = p[c + 1] - p[a + 1],
      vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    for (const k of [a, b, c]) {
      n[k] += nx;
      n[k + 1] += ny;
      n[k + 2] += nz;
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l;
    n[i + 1] /= l;
    n[i + 2] /= l;
  }
  return n;
}

export function withNormals(mesh: MeshData): MeshData {
  return mesh.normals ? mesh : { ...mesh, normals: computeNormals(mesh) };
}

/** Merges meshes into one (same material/part taken from the first). */
export function mergeMeshes(name: string, meshes: MeshData[]): MeshData {
  if (meshes.length === 0) throw new Error('mergeMeshes: nothing to merge');
  const vertexCount = meshes.reduce((s, m) => s + m.positions.length / 3, 0);
  const indexCount = meshes.reduce((s, m) => s + m.indices.length, 0);
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices = new Uint32Array(indexCount);
  let v = 0,
    i = 0;
  for (const m of meshes) {
    const mn = m.normals ?? computeNormals(m);
    positions.set(m.positions, v * 3);
    normals.set(mn, v * 3);
    if (m.uvs) uvs.set(m.uvs, v * 2);
    for (let k = 0; k < m.indices.length; k++) indices[i + k] = m.indices[k] + v;
    v += m.positions.length / 3;
    i += m.indices.length;
  }
  return { name, material: meshes[0].material, part: meshes[0].part, positions, normals, uvs, indices };
}

/** Applies a 4x4 column-major matrix (positions) and its rotation part (normals). */
export function transformMesh(mesh: MeshData, m: number[], name = mesh.name): MeshData {
  const p = mesh.positions;
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i],
      y = p[i + 1],
      z = p[i + 2];
    out[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    out[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    out[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  let normals: Float32Array | undefined;
  if (mesh.normals) {
    normals = new Float32Array(mesh.normals.length);
    const q = mesh.normals;
    for (let i = 0; i < q.length; i += 3) {
      const x = q[i],
        y = q[i + 1],
        z = q[i + 2];
      const nx = m[0] * x + m[4] * y + m[8] * z,
        ny = m[1] * x + m[5] * y + m[9] * z,
        nz = m[2] * x + m[6] * y + m[10] * z;
      const l = Math.hypot(nx, ny, nz) || 1;
      normals[i] = nx / l;
      normals[i + 1] = ny / l;
      normals[i + 2] = nz / l;
    }
  }
  return { ...mesh, name, positions: out, normals };
}

export function meshBounds(meshes: MeshData[]): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes)
    for (let i = 0; i < m.positions.length; i += 3)
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], m.positions[i + k]);
        max[k] = Math.max(max[k], m.positions[i + k]);
      }
  return { min, max };
}

/** Throws if the mesh has NaNs, out-of-range indices or degenerate data. Used by tests and the exporter. */
export function assertValidMesh(mesh: MeshData): void {
  if (mesh.positions.length % 3 !== 0) throw new Error(`${mesh.name}: positions not xyz`);
  if (mesh.indices.length % 3 !== 0 || mesh.indices.length === 0) throw new Error(`${mesh.name}: bad index count`);
  const n = mesh.positions.length / 3;
  for (const v of mesh.positions) if (!Number.isFinite(v)) throw new Error(`${mesh.name}: non-finite position`);
  for (const i of mesh.indices) if (i >= n) throw new Error(`${mesh.name}: index ${i} out of range (${n} vertices)`);
  if (mesh.normals && mesh.normals.length !== mesh.positions.length) throw new Error(`${mesh.name}: normals length`);
  if (mesh.uvs && mesh.uvs.length !== n * 2) throw new Error(`${mesh.name}: uvs length`);
}
