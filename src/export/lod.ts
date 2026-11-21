/** Deterministic, material/UV/crease-aware vertex-cluster decimation. Never edits the source mesh. */
import { computeNormals, meshBounds, type MeshData } from '../core/mesh';

export const LOD_PIXELS = [300, 100, 25] as const;

/** Pin open borders and duplicated UV/hard-normal seams so adjacent panels never pull apart. */
function protectedVertices(mesh: MeshData): Uint8Array {
  const count=mesh.positions.length/3, welded=new Uint32Array(count);
  const normals=mesh.normals ?? computeNormals(mesh);
  const first=new Map<string,number>(), seam=new Set<number>();
  for (let i=0;i<count;i++) {
    const key=[0,1,2].map(k=>Math.round(mesh.positions[i*3+k]*1e6)).join(',');
    const previous=first.get(key);
    if (previous===undefined) { first.set(key,i); welded[i]=i; }
    else {
      welded[i]=previous;
      const uvDiff=mesh.uvs && [0,1].some(k=>Math.abs(mesh.uvs![i*2+k]-mesh.uvs![previous*2+k])>1e-5);
      const normalDiff=[0,1,2].some(k=>Math.abs(normals[i*3+k]-normals[previous*3+k])>1e-3);
      if (uvDiff || normalDiff) seam.add(previous);
    }
  }
  const edges=new Map<string,{a:number;b:number;count:number}>();
  for (let i=0;i<mesh.indices.length;i+=3) for (let k=0;k<3;k++) {
    let a=welded[mesh.indices[i+k]], b=welded[mesh.indices[i+(k+1)%3]];
    if (a===b) continue;
    if (a>b) [a,b]=[b,a];
    const key=`${a},${b}`, edge=edges.get(key);
    if (edge) edge.count++;
    else edges.set(key,{a,b,count:1});
  }
  for (const e of edges.values()) if (e.count!==2) { seam.add(e.a); seam.add(e.b); }
  return Uint8Array.from(welded,id=>seam.has(id) ? 1 : 0);
}

function cluster(mesh: MeshData, cell: number, pinned: Uint8Array): MeshData {
  const bounds = meshBounds([mesh]);
  const normals = mesh.normals ?? computeNormals(mesh);
  const remap = new Uint32Array(mesh.positions.length / 3);
  const buckets = new Map<string, number>();
  const pos: number[] = [], uv: number[] = [], weights: number[] = [];
  for (let i=0;i<remap.length;i++) {
    // Separate normals at hard creases, and UV charts/wrap seams. Within each bucket UVs interpolate.
    const xyz = [0,1,2].map(k => Math.floor((mesh.positions[i*3+k]-bounds.min[k])/cell));
    const normal = [0,1,2].map(k => Math.round(normals[i*3+k]*3));
    const chart = mesh.uvs ? [0,1].map(k => Math.floor(mesh.uvs![i*2+k]*8)) : [];
    const key = pinned[i] ? `pin:${mesh.positions.slice(i*3,i*3+3).join(',')}:${normal.join(',')}:${chart.join(',')}` : [...xyz,...normal,...chart].join(',');
    let id = buckets.get(key);
    if (id === undefined) {
      id = weights.length;
      buckets.set(key,id);
      weights.push(0); pos.push(0,0,0); uv.push(0,0);
    }
    remap[i] = id;
    weights[id]++;
    for (let k=0;k<3;k++) pos[id*3+k] += mesh.positions[i*3+k];
    for (let k=0;k<2;k++) uv[id*2+k] += mesh.uvs?.[i*2+k] ?? 0;
  }
  for (let i=0;i<weights.length;i++) {
    for (let k=0;k<3;k++) pos[i*3+k] /= weights[i];
    for (let k=0;k<2;k++) uv[i*2+k] /= weights[i];
  }
  const indices: number[] = [], seen = new Set<string>();
  for (let i=0;i<mesh.indices.length;i+=3) {
    const ids = [remap[mesh.indices[i]],remap[mesh.indices[i+1]],remap[mesh.indices[i+2]]];
    if (new Set(ids).size < 3) continue;
    const key = [...ids].sort((a,b) => a-b).join(',');
    if (seen.has(key)) continue;
    const [a,b,c] = ids.map(j => pos.slice(j*3,j*3+3));
    const ab=b.map((v,k)=>v-a[k]), ac=c.map((v,k)=>v-a[k]);
    if (Math.hypot(ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0]) < 1e-10) continue;
    seen.add(key); indices.push(...ids);
  }
  // Compact away unused vertices (a lower-detail mesh must also save vertex-buffer memory).
  const used = new Map<number,number>(), positions: number[] = [], uvs: number[] = [];
  const compact = indices.map(i => {
    let j=used.get(i);
    if (j === undefined) { j=used.size; used.set(i,j); positions.push(...pos.slice(i*3,i*3+3)); uvs.push(...uv.slice(i*2,i*2+2)); }
    return j;
  });
  const result: MeshData = { ...mesh, positions:new Float32Array(positions), indices:new Uint32Array(compact), uvs:mesh.uvs ? new Float32Array(uvs) : undefined, normals:undefined };
  result.normals = computeNormals(result);
  return result;
}

/** Approximate ratio, preserving chart boundaries and creases over a strict polygon target. */
export function decimateMesh(mesh: MeshData, ratio: number): MeshData {
  if (!(ratio > 0 && ratio < 1)) throw new Error('LOD ratio must be between zero and one');
  const bounds = meshBounds([mesh]);
  const extent = Math.max(...bounds.max.map((v,i)=>v-bounds.min[i]));
  if (!extent || mesh.indices.length < 36) return mesh;
  let cell = extent / Math.sqrt(mesh.indices.length / 3 * ratio);
  let best = mesh;
  const pinned = protectedVertices(mesh);
  for (let pass=0;pass<7;pass++,cell*=1.45) {
    const reduced = cluster(mesh,cell,pinned);
    if (reduced.indices.length >= 36 && reduced.indices.length < best.indices.length) best=reduced;
    if (best.indices.length <= mesh.indices.length*ratio) break;
  }
  return best;
}

/** Static/parked-car LOD families; deliberately NOT registered as simultaneous vehicle flexbodies. */
export function buildMeshLods(meshes: MeshData[]): MeshData[] {
  const out: MeshData[] = [];
  for (const mesh of meshes) {
    if (mesh.prop || mesh.indices.length < 256*3) continue;
    const medium = decimateMesh(mesh,0.48), low = decimateMesh(medium,0.35);
    if (medium.indices.length >= mesh.indices.length || low.indices.length >= medium.indices.length) continue;
    const family = `${mesh.name}_lod`;
    for (const [i,m] of [mesh,medium,low].entries()) out.push({...m,name:`${family}_L${LOD_PIXELS[i]}`});
  }
  return out;
}
