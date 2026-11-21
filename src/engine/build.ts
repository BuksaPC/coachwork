/**
 * Procedural 3D engine. Crank axis along Y, front (belt end) toward -Y, bbox centred on x=0,y=0, lowest point z=0.
 * The geometry is cached per resolved configuration so simulateEngine (size) and buildEngineMeshes share one build.
 */
import type { EngineSpec } from '../core/contracts';
import type { Values } from '../core/design';
import type { MeshData } from '../core/mesh';
import { meshBounds } from '../core/mesh';
import type { MaterialId } from '../core/mesh';
import { resolveCfg, type EngineCfg, type Row } from './config';
import { Kit, add, bezier, cross, lerp, mul, norm, smoothPath, sub, type V3 } from './geo';
import { layoutDynamics } from './model/layout';
import { electricMotorMeshes } from './electric-geometry';
import { electricSpec } from './electric';
import { resolveParams } from '../core/params';
import { engineParamDefs } from './params';

export interface Geometry {
  meshes: MeshData[];
  size: V3;
  triangles: number;
}

type Mat = MaterialId;

interface RowGeo {
  row: Row;
  idx: number;
  sI: number; // intake side sign along the lateral axis
  sE: number;
  bw: number;
  headH: number;
  deck: number;
  axPort: number;
  yMin: number;
  yMax: number;
  lr: V3;
  ar: V3;
  at(lat: number, y: number, ax: number): V3;
  box(k: Kit, group: string, mat: Mat, lat: number, y: number, ax: number, wLat: number, lenY: number, hAx: number): void;
}

const EY: V3 = [0, 1, 0];

export function turboScales(c: EngineCfg): number[] {
  const d = c.turboD / 0.05;
  if (c.asp === 'compound') return [d * 0.8, d * 1.35];
  if (c.asp === 'sequential') return [d * 0.75, d];
  return Array(Math.max(0, c.turbos + (c.asp === 'quad_turbo' ? 0 : 0))).fill(d);
}

function turbo(k: Kit, centre: V3, s: number, outDir: V3, withDownpipe: boolean, rear: number): { compOut: V3; compIn: V3; downEnd: V3 } {
  // axis along Y: compressor toward -Y, turbine toward +Y. Centre is the turbine scroll centre.
  const Rt = 0.044 * s, Rc = 0.05 * s;
  const bear = 0.062 * s;
  const yT = centre[1];
  const yC = yT - bear - 0.012 * s;
  const cT: V3 = [centre[0], yT, centre[2]];
  const cC: V3 = [centre[0], yC, centre[2]];
  // turbine
  k.cylC('turbo', 'exhaust', cT, EY, Rt * 0.85, 0.034 * s, 16);
  k.scroll('turbo', 'exhaust', [cT[0], cT[1], cT[2]], EY, Rt * 0.55, Rt * 0.95, 0.03 * s, 8, 20, 0.6);
  k.cyl('turbo', 'exhaust', [cT[0], yT + 0.015 * s, cT[2]], [cT[0], yT + 0.07 * s, cT[2]], Rt * 0.55, Rt * 0.42, 14);
  // bearing housing
  k.cyl('turbo', 'engine_block', [cT[0], yT - 0.012 * s, cT[2]], [cT[0], yC + 0.012 * s, cT[2]], 0.03 * s, 0.026 * s, 12);
  // compressor
  k.cylC('turbo', 'metal_bare', cC, EY, Rc * 0.82, 0.03 * s, 18);
  const exit = k.scroll('turbo', 'metal_bare', cC, EY, Rc * 0.45, Rc * 0.95, 0.032 * s, 8, 20, 2.4);
  void exit;
  k.cyl('turbo', 'metal_bare', [cC[0], yC - 0.012 * s, cC[2]], [cC[0], yC - 0.075 * s, cC[2]], Rc * 0.6, Rc * 0.52, 14);
  k.cyl('turbo', 'rubber', [cC[0], yC - 0.07 * s, cC[2]], [cC[0], yC - 0.095 * s, cC[2]], Rc * 0.56, Rc * 0.56, 12);
  const compOut: V3 = [cC[0] + 0.0, yC, cC[2] + Rc * 0.98];
  k.cyl('turbo', 'metal_bare', [compOut[0], compOut[1], compOut[2] - 0.02 * s], [compOut[0], compOut[1], compOut[2] + 0.035 * s], 0.019 * s, 0.019 * s, 10);
  const compIn: V3 = [cC[0], yC - 0.095 * s, cC[2]];
  let downEnd: V3 = [cT[0], yT + 0.07 * s, cT[2]];
  if (withDownpipe) {
    const p0: V3 = [cT[0], yT + 0.07 * s, cT[2]];
    const z1 = Math.max(0.045, centre[2] - 0.2);
    const pts = smoothPath([p0, add(p0, [0, 0.05, 0]), [p0[0] + outDir[0] * -0.02, p0[1] + 0.12, lerp(p0, [p0[0], p0[1], z1], 0.55)[2]], [p0[0] * 0.9, rear, z1]], 5);
    k.tube('exhaust', 'exhaust', pts, 0.026 * Math.max(0.9, s), 10, false, true);
    downEnd = pts[pts.length - 1];
  }
  return { compOut, compIn, downEnd };
}

function bounds(meshes: MeshData[]): { min: V3; max: V3 } {
  const b = meshBounds(meshes);
  return { min: b.min as V3, max: b.max as V3 };
}

const cache = new Map<string, Geometry>();

export function getGeometry(c: EngineCfg): Geometry {
  const key = JSON.stringify(c.v);
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const g = buildGeometry(c);
  cache.set(key, g);
  if (cache.size > 8) cache.delete(cache.keys().next().value as string);
  return g;
}

export function buildEngineMeshes(values: Values, _spec?: EngineSpec): MeshData[] {
  if (values.type === 'electric') return electricMotorMeshes(_spec ?? electricSpec(resolveParams(engineParamDefs, values)));
  const g = getGeometry(resolveCfg(values));
  return g.meshes.map((m) => ({ ...m }));
}

export function buildGeometry(c: EngineCfg): Geometry {
  const k = new Kit('engine');
  const rotary = c.layout === 'rotary';
  const n = c.cyl;
  const bore = rotary ? 0.09 : c.bore;
  const stroke = rotary ? 0.06 : c.stroke;
  const tubeSeg = 8;

  // --- rotary dimensions
  const kR = Math.cbrt(c.chamberL / 0.654);
  const Rr = 0.105 * kR, eR = 0.015 * kR, Br = 0.08 * kR;

  const panDepth = c.lube === 'dry' ? 0.05 : Math.min(0.12, 0.072 + 0.009 * c.dispL);
  const crankHalf = rotary ? Rr - eR + 0.03 : stroke / 2 + 0.075;
  const zc = panDepth + crankHalf;

  // --- rows
  const rows: RowGeo[] = c.rows.map((row, idx) => {
    const staggerW = row.staggered ? 0.04 : 0;
    const bw = rotary ? 2 * (Rr + eR) + 0.035 : bore + 0.07 + staggerW;
    const headH = rotary ? 0 : (c.valvetrain === 'ohv' ? 0.1 : c.valvetrain === 'sohc' ? 0.125 : c.valvetrain === 'pneumatic' ? 0.15 : 0.155) + 0.008 * (c.valves - 2);
    const deck = rotary ? Rr - eR + 0.03 : c.deck;
    const sI = row.phi > 0.001 ? -1 : 1;
    const sE = -sI;
    const lr: V3 = [Math.cos(row.phi), 0, -Math.sin(row.phi)];
    const ar: V3 = [Math.sin(row.phi), 0, Math.cos(row.phi)];
    const ys = row.cyls.map((q) => q.y);
    const half = rotary ? Br / 2 + 0.01 : c.spacing / 2;
    const rg: RowGeo = {
      row, idx, sI, sE, bw, headH, deck, axPort: rotary ? 0.35 * (Rr - eR) : deck + headH * 0.45,
      yMin: Math.min(...ys) - half, yMax: Math.max(...ys) + half, lr, ar,
      at: (lat, y, ax) => [ar[0] * ax + lr[0] * lat, y, zc + ar[2] * ax + lr[2] * lat],
      box: (kk, group, mat, lat, y, ax, wLat, lenY, hAx) => kk.obox(group, mat, rg.at(lat, y, ax), lr, EY, ar, wLat, lenY, hAx)
    };
    return rg;
  });
  if (rotary) {
    // rotor housings stacked along Y
    const pitch = Br + 0.03;
    rows[0].row.cyls.forEach((q, i) => { q.y = (i - (rows[0].row.cyls.length - 1) / 2) * pitch; });
    rows[0].yMin = rows[0].row.cyls[0].y - Br / 2 - 0.03;
    rows[0].yMax = rows[0].row.cyls[rows[0].row.cyls.length - 1].y + Br / 2 + 0.03;
  }
  const yMinAll = Math.min(...rows.map((r) => r.yMin));
  const yMaxAll = Math.max(...rows.map((r) => r.yMax));
  const yMid = (yMinAll + yMaxAll) / 2;
  const caseHW = Math.max(stroke / 2 + 0.075, rows[0].bw / 2);
  const flyR = 0.15 + 0.0015 * c.flywheel;
  const yPlane = yMinAll - 0.07; // accessory belt plane

  // ============================================================== BOTTOM END
  if (rotary) {
    const poly: [number, number][] = [];
    const polyIn: [number, number][] = [];
    for (let i = 0; i < 60; i++) {
      const th = (i / 60) * Math.PI * 2;
      poly.push([(Rr * Math.cos(th) + eR * Math.cos(3 * th)) + Math.sign(Math.cos(th)) * 0.0 + Math.cos(th) * 0.018, zc + Rr * Math.sin(th) + eR * Math.sin(3 * th) + Math.sin(th) * 0.018]);
      polyIn.push([(Rr * Math.cos(th) + eR * Math.cos(3 * th)) * 1.0 + Math.cos(th) * 0.03, zc + (Rr * Math.sin(th) + eR * Math.sin(3 * th)) + Math.sin(th) * 0.03]);
    }
    void polyIn;
    const ys = rows[0].row.cyls.map((q) => q.y);
    for (const y of ys) k.extrudeY('block', 'engine_block', poly, y - Br / 2, y + Br / 2, 0, zc);
    // plates between rotors, front and rear
    const plate: [number, number][] = poly.map(([x, z]) => [x * 0.97, zc + (z - zc) * 0.97]);
    for (let i = 0; i <= ys.length; i++) {
      const y0 = i === 0 ? ys[0] - Br / 2 - 0.03 : ys[i - 1] + Br / 2;
      const y1 = i === ys.length ? ys[ys.length - 1] + Br / 2 + 0.03 : ys[i] - Br / 2;
      k.extrudeY('head', 'engine_head', plate, y0, y1, 0, zc);
    }
    // tie rods and fins
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      const x = Math.cos(a) * (Rr + eR * 0.2 + 0.012) * 1.0, z = zc + Math.sin(a) * (Rr - eR * 0.4 + 0.012);
      k.cyl('block', 'metal_bare', [x, yMinAll, z], [x, yMaxAll, z], 0.006, 0.006, 6);
    }
    // eccentric shaft nose
    k.cyl('block', 'engine_block', [0, yMinAll, zc], [0, yMinAll - 0.05, zc], 0.04, 0.04, 14);
  } else {
    // crankcase
    const yA = yMinAll - 0.005, yB = yMaxAll + 0.005;
    const wide = rows.length > 1 ? Math.max(caseHW, 0.08 + stroke / 2) : caseHW;
    k.box('block', 'engine_block', [-wide, yA, zc - crankHalf], [wide, yB, zc + 0.02]);
    k.box('block', 'engine_block', [-wide - 0.008, yA, zc - crankHalf], [wide + 0.008, yB, zc - crankHalf + 0.018]); // pan rail
    for (const r of rows) {
      // block part: one box for the whole row
      const len = r.yMax - r.yMin;
      r.box(k, 'block', 'engine_block', 0, (r.yMin + r.yMax) / 2, r.deck / 2 + 0.0, r.bw, len, r.deck);
      r.box(k, 'block', 'engine_block', 0, (r.yMin + r.yMax) / 2, r.deck - 0.006, r.bw + 0.012, len + 0.006, 0.012); // deck plate
      // cylinder ribs
      for (const q of r.row.cyls) {
        for (const s of [-1, 1]) r.box(k, 'block', 'engine_block', s * (r.bw / 2 + 0.004), q.y, r.deck * 0.45, 0.01, 0.012, r.deck * 0.7);
      }
      // Cast core/freeze plugs and head fasteners follow each model cylinder and its bank angle.
      // Keep the existing envelope: these sit within the rib/deck overhang, so engine fit remains meaningful.
      for (const q of r.row.cyls) for (const side of [-1,1]) {
        const p = r.at(side * r.bw / 2, q.y, r.deck * 0.48);
        k.cyl('core_plugs', 'metal_bare', p, add(p,mul(r.lr,side*0.003)), Math.min(bore*0.22,r.deck*0.14), undefined, 12);
        const bolt = r.at(side*r.bw*0.36,q.y,r.deck+0.008);
        k.cyl('head_bolts', 'metal_bare', bolt, add(bolt,mul(r.ar,0.006)), bore*0.065, undefined, 6);
      }
      // head
      r.box(k, 'head', 'engine_head', 0, (r.yMin + r.yMax) / 2, r.deck + r.headH / 2, r.bw + 0.004, len + 0.004, r.headH);
      r.box(k, 'head', 'engine_head', 0, (r.yMin + r.yMax) / 2, r.deck + r.headH - 0.006, r.bw + 0.014, len + 0.01, 0.012);
      // valve/cam cover
      const top = r.deck + r.headH;
      const mid = (r.yMin + r.yMax) / 2;
      const L = len - 0.01;
      switch (c.valvetrain) {
        case 'ohv':
          r.box(k, 'cover', 'engine_cover', 0, mid, top + 0.022, r.bw * 0.66, L, 0.044);
          r.box(k, 'cover', 'engine_cover', 0, mid, top + 0.004, r.bw * 0.74, L + 0.012, 0.012);
          break;
        case 'sohc':
          r.box(k, 'cover', 'engine_cover', 0, mid, top + 0.028, r.bw * 0.62, L, 0.056);
          r.box(k, 'cover', 'engine_cover', 0, mid, top + 0.005, r.bw * 0.78, L + 0.012, 0.012);
          break;
        case 'dohc':
        case 'desmo':
          r.box(k, 'cover', 'engine_cover', 0, mid, top + 0.03, r.bw * 0.84, L, 0.06);
          r.box(k, 'cover', 'engine_cover', 0, mid, top + 0.005, r.bw * 0.9, L + 0.012, 0.012);
          for (const s of [-1, 1]) r.box(k, 'cover', 'engine_cover', s * r.bw * 0.2, mid, top + 0.066, r.bw * 0.2, L - 0.02, 0.012);
          if (c.valvetrain === 'desmo') for (const q of r.row.cyls) for (const s of [-1, 1]) r.box(k, 'cover', 'engine_cover', s * r.bw * 0.34, q.y, top + 0.062, 0.02, 0.03, 0.03);
          break;
        case 'pneumatic':
          r.box(k, 'cover', 'carbon', 0, mid, top + 0.025, r.bw * 0.82, L, 0.05);
          for (const q of r.row.cyls) for (const s of [-1, 1]) k.cylC('cover', 'metal_bare', r.at(s * r.bw * 0.22, q.y, top + 0.07), r.ar, 0.014, 0.045, 8);
          break;
      }
      // coils / plugs and cover bolts
      const coverTop = top + (c.valvetrain === 'ohv' ? 0.044 : c.valvetrain === 'sohc' ? 0.056 : 0.066);
      for (const q of r.row.cyls) {
        if (c.valvetrain === 'ohv') {
          for (const s of [-1, 1]) k.cylC('cover', 'trim_black', r.at(s * r.bw * 0.4, q.y + q.lat, top + 0.02), r.lr, 0.012, 0.05, 8);
        } else {
          k.cylC('cover', 'trim_black', r.at(q.lat, q.y, coverTop + 0.01), r.ar, 0.015, 0.075, 8);
          k.cylC('cover', 'trim_black', r.at(q.lat, q.y, coverTop + 0.055), r.ar, 0.019, 0.02, 8);
        }
        for (const s of [-1, 1]) k.cylC('cover', 'metal_bare', r.at(s * r.bw * (c.valvetrain === 'ohv' ? 0.3 : 0.42), q.y + c.spacing * 0.28, coverTop + 0.003), r.ar, 0.0065, 0.008, 6);
      }
      // oil-fill cap
      k.cylC('cover', 'trim_black', r.at(0, r.yMin + 0.03, coverTop + 0.012), r.ar, 0.02, 0.025, 10);
    }
  }

  // oil pan
  {
    const wide = rotary ? Math.max(0.12, Rr * 0.9) : Math.max(caseHW, rows.length > 1 ? 0.08 + stroke / 2 : caseHW);
    const yA = yMinAll - 0.005, yB = yMaxAll + 0.005;
    const matPan: Mat = c.lube === 'dry' ? 'metal_bare' : 'engine_block';
    const top = zc - crankHalf + 0.002;
    if (c.lube === 'dry') {
      k.box('pan', matPan, [-wide + 0.005, yA, 0], [wide - 0.005, yB, top]);
      for (let i = 0; i < 6; i++) k.box('pan', matPan, [-wide - 0.006, yA + 0.02 + i * ((yB - yA - 0.04) / 5) - 0.004, top * 0.3], [wide + 0.006, yA + 0.02 + i * ((yB - yA - 0.04) / 5) + 0.004, top * 0.9]);
      // remote tank and scavenge pump
      k.cylC('pan', 'metal_bare', [-wide - 0.07, yB - 0.1, top + 0.08], [0, 0, 1], 0.055, 0.2, 14);
      k.cyl('pan', 'metal_bare', [-wide - 0.07, yB - 0.1, top + 0.18], [-wide - 0.07, yB - 0.1, top + 0.2], 0.032, 0.02, 10);
      k.cyl('pan', 'metal_bare', [-wide + 0.01, yA + 0.05, top * 0.5], [-wide - 0.07, yB - 0.1, top + 0.0], 0.007, 0.007, 6);
    } else {
      k.box('pan', matPan, [-wide + 0.02, yA + 0.02, top * 0.42], [wide - 0.02, yB - 0.02, top]);
      k.box('pan', matPan, [-wide + 0.05, yA + 0.05, 0], [wide - 0.05, yB - 0.12, top * 0.45]);
      k.box('pan', matPan, [-wide + 0.05, yB - 0.14, 0], [wide - 0.05, yB - 0.02, top * 0.5]);
      k.cylC('pan', 'metal_bare', [0, yMinAll + 0.04, 0.012], [0, 0, 1], 0.012, 0.01, 8); // drain plug
    }
  }

  // ============================================================== FRONT: timing cover, accessory drive
  {
    const w = rotary ? Rr + 0.03 : Math.max(caseHW, rows[0].bw / 2) * (rows.length > 1 ? 1.1 : 1.0);
    const zLo = zc - crankHalf + 0.01;
    const zHi = rotary ? zc + Rr - eR : rows.length > 1 ? zc + 0.16 : zc + Math.min(rows[0].deck, 0.2);
    k.box('drive', 'trim_black', [-w, yMinAll - 0.055, zLo], [w, yMinAll, zHi]);
    // accessory pulleys at the belt plane
    const pul: { x: number; z: number; r: number }[] = [{ x: 0, z: zc, r: 0.0612 }];
    const wp = { x: -0.085 * (rows.length > 1 ? 0.6 : 1), z: zc + Math.min(0.2, 0.12 + stroke), r: 0.045 };
    const alt = { x: 0.16, z: zc + 0.075, r: 0.032 };
    const ac = { x: 0.15, z: zc - 0.07, r: 0.05 };
    const tens = { x: 0.065, z: zc + 0.155, r: 0.026 };
    pul.push(wp, alt, tens);
    if (c.valvetrain !== 'none') pul.push(ac);
    // supercharger drive pulley
    let blowerPulley: { x: number; z: number; r: number } | null = null;
    if (c.scType && c.scType !== 'centrifugal') {
      blowerPulley = { x: 0, z: zc + Math.min(0.3, 0.2 + rows[0].deck * 0.5), r: 0.0612 / c.blowerRatio };
      pul.push(blowerPulley);
    }
    let sideBlowerPulley: { x: number; z: number; r: number } | null = null;
    if (c.scType === 'centrifugal') {
      sideBlowerPulley = { x: -0.22, z: zc + 0.04, r: 0.0612 / c.blowerRatio };
      pul.push(sideBlowerPulley);
    }
    // The long-crank package includes an additional tuned inertia/damper disk.
    const damperMass = layoutDynamics(c).damperMassKg;
    if (damperMass > 0) {
      const radius = .7 * c.bore;
      const thickness = damperMass / (7800 * Math.PI * radius * radius);
      k.cylC('torsional_damper', 'metal_bare', [0, yPlane - .05 - thickness / 2, zc], EY, radius, thickness, 20);
      k.cylC('torsional_damper', 'rubber', [0, yPlane - .05 - thickness / 2, zc], EY, radius * 1.01, thickness * .25, 20);
    }
    // pulleys
    pul.forEach((p, i) => {
      const halfWidth = i === 0 && c.x.lightPulley ? 0.008 : 0.014;
      k.cyl('drive', 'metal_bare', [p.x, yPlane - halfWidth, p.z], [p.x, yPlane + halfWidth, p.z], p.r, p.r, 16);
      k.cyl('drive', 'metal_bare', [p.x, yPlane + 0.014, p.z], [p.x, yMinAll - 0.01, p.z], p.r * 0.35, p.r * 0.35, 8);
      if (i === 0) {
        k.cyl('drive', 'rubber', [0, yPlane - 0.026, zc], [0, yPlane - 0.014, zc], p.r * 0.88, p.r * 0.88, 16);
        k.cyl('drive', 'metal_bare', [0, yPlane - 0.04, zc], [0, yPlane - 0.026, zc], p.r * 0.45, p.r * 0.45, 12);
      }
    });
    // alternator and A/C compressor bodies
    k.cylC('drive', 'engine_block', [alt.x, yMinAll + 0.05, alt.z], EY, 0.052, 0.1, 14);
    k.cylC('drive', 'metal_bare', [alt.x, yMinAll + 0.11, alt.z], EY, 0.03, 0.03, 10);
    if (c.valvetrain !== 'none') k.cylC('drive', 'metal_bare', [ac.x, yMinAll + 0.05, ac.z], EY, 0.06, 0.1, 14);
    k.cylC('drive', 'metal_bare', [wp.x, yMinAll + 0.0, wp.z], EY, 0.04, 0.02, 12);
    // belt = convex hull of sampled pulley circles
    const pts: [number, number][] = [];
    for (const p of pul) for (let i = 0; i < 16; i++) pts.push([p.x + Math.cos((i / 16) * Math.PI * 2) * (p.r + 0.003), p.z + Math.sin((i / 16) * Math.PI * 2) * (p.r + 0.003)]);
    const hull = convexHull(pts);
    k.ribbon('drive', 'rubber', hull, yPlane, 0.022, 0.004);
    drivePulleys.blower = blowerPulley;
    drivePulleys.side = sideBlowerPulley;
  }

  // ============================================================== REAR: flywheel housing, starter
  {
    let y0 = yMaxAll;
    if (c.hybrid !== 'none' && c.hybridPlacement === 'crank') {
      const motorW = Math.min(0.11, 0.055 + 0.00012 * c.motorKw);
      const motorR = Math.min(flyR * 1.08, 0.115 + 0.00012 * c.motorNm);
      k.cyl('hybrid_motor', 'engine_cover', [0, y0, zc], [0, y0 + motorW, zc], motorR, motorR, 28);
      k.cyl('hybrid_motor', 'metal_bare', [0, y0 + 0.006, zc], [0, y0 + motorW - 0.006, zc], motorR * 0.45, motorR * 0.45, 20);
      y0 += motorW;
      const invW = 0.16, invL = 0.13, invH = 0.065;
      const invX = -(caseHW + invW / 2 + 0.025), invY = yMaxAll - invL * 0.1, invZ = zc + 0.08;
      k.box('hybrid_inverter', 'engine_cover', [invX - invW / 2, invY - invL / 2, invZ], [invX + invW / 2, invY + invL / 2, invZ + invH]);
      for (let i = 0; i < 6; i++) k.box('hybrid_inverter', 'metal_bare', [invX - invW / 2 + 0.01 + i * 0.025, invY - invL / 2 - 0.002, invZ + invH], [invX - invW / 2 + 0.018 + i * 0.025, invY + invL / 2 + 0.002, invZ + invH + 0.012]);
      const cable = smoothPath([[invX + invW / 2, invY, invZ + 0.025], [invX + invW / 2 + 0.04, invY + 0.03, invZ + 0.04], [-motorR * 0.75, yMaxAll + motorW * 0.45, zc + motorR * 0.45]], 5);
      k.tube('hybrid_cable', 'light_indicator', cable, 0.009, 8, true, true);
    }
    const y1 = y0 + 0.1;
    k.cyl('bell', 'engine_block', [0, y0, zc], [0, y0 + 0.035, zc], flyR * 0.86, flyR, 28);
    k.cyl('bell', 'engine_block', [0, y0 + 0.035, zc], [0, y1, zc], flyR, flyR * 1.05, 28);
    k.cyl('bell', 'metal_bare', [0, y1, zc], [0, y1 + 0.006, zc], flyR * 1.05, flyR * 1.05, 28);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      k.cylC('bell', 'metal_bare', [Math.cos(a) * flyR * 1.0, y1 + 0.012, zc + Math.sin(a) * flyR * 1.0], EY, 0.008, 0.016, 6);
    }
    k.cylC('bell', 'metal_bare', [flyR * 0.82, y0 + 0.07, zc - flyR * 0.35], EY, 0.04, 0.14, 12);
    k.cylC('bell', 'trim_black', [flyR * 0.82, y0 + 0.16, zc - flyR * 0.35], EY, 0.025, 0.04, 8);
  }

  // oil filter + dipstick
  if (!rotary) {
    const side = -1;
    k.cylC('block', 'metal_bare', [side * (caseHW + 0.045), yMinAll + 0.09, zc - crankHalf * 0.5], [1, 0, 0], 0.037, 0.1, 14);
    k.cylC('block', 'trim_black', [side * (caseHW + 0.008), yMinAll + 0.09, zc - crankHalf * 0.5], [1, 0, 0], 0.03, 0.02, 10);
    k.cyl('block', 'metal_bare', [caseHW * 0.9, yMinAll + 0.1, zc - 0.02], [caseHW + 0.02, yMinAll + 0.1, zc + 0.12], 0.004, 0.004, 5);
    k.cylC('block', 'trim_black', [caseHW + 0.02, yMinAll + 0.1, zc + 0.125], [0, 0, 1], 0.008, 0.012, 6);
  }

  // ============================================================== INTAKE
  const nCyl = n;
  const rowsN = rows.length;
  const dispM3 = c.dispL / 1000;
  const lenRowsY = yMaxAll - yMinAll;
  let rp = Math.sqrt((c.plenum * dispM3) / (Math.PI * (lenRowsY + 0.05)));
  rp = Math.min(0.11, Math.max(0.028, rp));
  if (c.intake === 'itb') rp = 0.03;
  const runnerExtra = Math.max(0, c.runner - 0.12);
  // plenum centre
  let plenumC: V3;
  if (rowsN === 1) plenumC = rows[0].at(rows[0].sI * (rows[0].bw / 2 + 0.03 + rp + 0.2 * runnerExtra), yMid, rows[0].axPort + 0.02 + rp + 0.3 * runnerExtra);
  else {
    let zV = 0;
    for (const r of rows) zV = Math.max(zV, r.at(r.sI * r.bw / 2, yMid, r.deck + r.headH)[2]);
    plenumC = [0, yMid, zV + rp * 0.55 + 0.012 + 0.25 * runnerExtra];
  }
  const blowerOnTop = c.scType === 'roots' || c.scType === 'twinscrew';
  const throttleY = yMinAll - 0.02;
  let throttleIn: V3 = [plenumC[0], yMinAll - 0.11, plenumC[2]];
  let intakeTop = plenumC[2] + rp;
  if (c.intake !== 'itb' && !blowerOnTop) {
    // plenum body
    const y0 = yMinAll + 0.01, y1 = yMaxAll - 0.01;
    k.tube('intake', 'engine_cover', [[plenumC[0], y0, plenumC[2]], [plenumC[0], y1, plenumC[2]]], rp, 14, true, true);
    k.cylC('intake', 'engine_cover', [plenumC[0], yMid, plenumC[2]], EY, rp * 1.08, 0.012, 14);
    // runners
    for (const r of rows) {
      for (const q of r.row.cyls) {
        const p0 = r.at(r.sI * r.bw / 2, q.y, r.axPort);
        const pa = add(p0, mul(r.lr, r.sI * 0.04));
        const toRow = norm([p0[0] - plenumC[0], 0, p0[2] - plenumC[2]]);
        const entry: V3 = [plenumC[0] + toRow[0] * rp * 0.7, q.y, plenumC[2] + toRow[2] * rp * 0.7 - 0.0];
        const midp = lerp(pa, entry, 0.55);
        const pts = smoothPath([p0, pa, midp, entry], 4);
        k.tube('intake', 'engine_cover', pts, c.x.runnerD * 0.45, 8, true, false);
        k.cylC('intake', 'engine_cover', p0, mul(r.lr, r.sI), 0.023, 0.014, 8);
      }
    }
    // fuel rails
    if (c.fuelSys !== 'carb') for (const r of rows) {
      const p = r.at(r.sI * (r.bw / 2 + 0.03), 0, r.axPort + 0.03);
      k.tube('intake', 'metal_bare', [[p[0], r.yMin + 0.03, p[2]], [p[0], r.yMax - 0.03, p[2]]], 0.007, 6, true, true);
    }
    // throttle body at the front of the plenum
    k.cyl('intake', 'metal_bare', [plenumC[0], yMinAll + 0.01, plenumC[2]], [plenumC[0], throttleY - 0.035, plenumC[2]], c.x.throttleD / 2, c.x.throttleD / 2, 14);
    k.cylC('intake', 'trim_black', [plenumC[0] + 0.0, throttleY - 0.01, plenumC[2] + 0.03], [1, 0, 0], 0.007, 0.07, 6);
    throttleIn = [plenumC[0], throttleY - 0.035, plenumC[2]];
    intakeTop = plenumC[2] + rp;
    if (c.intake === 'carbs') {
      // replace the throttle body by carburettors on top
      const count = Math.max(1, c.carbCount);
      for (let i = 0; i < count; i++) {
        const y = lenRowsY > 0 ? yMinAll + 0.05 + ((i + 0.5) / count) * (lenRowsY - 0.1) : yMid;
        const cx = plenumC[0], cz = plenumC[2] + rp;
        k.box('intake', 'metal_bare', [cx - 0.05, y - 0.05, cz], [cx + 0.05, y + 0.05, cz + 0.07]);
        const bar = c.barrels;
        for (let b = 0; b < bar; b++) {
          const ox = bar > 2 ? (b % 2 ? 0.026 : -0.026) : 0, oy = bar > 2 ? (b < 2 ? -0.026 : 0.026) : (b - (bar - 1) / 2) * 0.05;
          k.cylC('intake', 'trim_chrome', [cx + ox, y + oy, cz + 0.07 + 0.03], [0, 0, 1], 0.022, 0.06, 10);
          if (c.filter === 'cone' || c.filter === 'none') {
            k.cyl('intake', c.filter === 'cone' ? 'trim_chrome' : 'trim_chrome', [cx + ox, y + oy, cz + 0.1], [cx + ox, y + oy, cz + (c.filter === 'cone' ? 0.19 : 0.12)], c.filter === 'cone' ? 0.05 : 0.034, c.filter === 'cone' ? 0.032 : c.x.stacks ? 0.042 : 0.023, 12);
          }
        }
        k.cylC('intake', 'metal_bare', [cx + 0.07, y, cz + 0.03], [1, 0, 0], 0.006, 0.05, 6);
      }
      if (c.filter === 'paper' || c.filter === 'foam') {
        const zt = plenumC[2] + rp + 0.075;
        k.box('intake', 'trim_black', [plenumC[0] - 0.09, yMinAll + 0.02, zt], [plenumC[0] + 0.09, yMaxAll - 0.02, zt + (c.filter === 'paper' ? 0.07 : 0.035)]);
      }
      intakeTop = plenumC[2] + rp + 0.2;
      throttleIn = [plenumC[0], throttleY - 0.035, plenumC[2]];
    }
  } else if (c.intake === 'itb') {
    // individual throttle bodies on short stacks
    const rr = Math.max(0.01, Math.min(0.05, c.x.runnerD / 2, c.x.throttleD / 2));
    const tops: V3[] = [];
    for (const r of rows) {
      const dirS = norm(add(mul(r.lr, r.sI * 0.5), mul(r.ar, 0.85)));
      for (const q of r.row.cyls) {
        const p0 = r.at(r.sI * r.bw / 2, q.y, r.axPort);
        const base = add(p0, mul(r.lr, r.sI * 0.03));
        const L = Math.max(0.06, c.runner);
        const p1 = add(base, mul(dirS, L));
        k.cyl('intake', 'metal_bare', add(p0, mul(r.lr, r.sI * 0.0)), base, rr * 1.15, rr, 10);
        k.cyl('intake', 'engine_cover', base, add(base, mul(dirS, L * 0.4)), rr, rr, 10);
        k.cylC('intake', 'trim_black', add(base, mul(dirS, L * 0.4)), cross(dirS, EY), 0.006, rr * 2.3, 6);
        k.cyl('intake', 'metal_bare', add(base, mul(dirS, L * 0.4)), p1, rr, rr * 1.05, 10);
        const trumpetEnd = add(p1, mul(dirS, 0.035));
        if (c.filter === 'cone') k.cyl('intake', 'trim_chrome', p1, add(p1, mul(dirS, 0.09)), rr * 1.2, rr * 1.9, 12);
        else k.cyl('intake', 'trim_chrome', p1, trumpetEnd, rr * 1.05, rr * (c.x.stacks ? 1.8 : 1.08), 12);
        tops.push(c.filter === 'cone' ? add(p1, mul(dirS, 0.09)) : trumpetEnd);
      }
      const rail = add(r.at(r.sI * (r.bw / 2 + 0.05), 0, r.axPort + 0.07), [0, 0, 0]);
      k.tube('intake', 'metal_bare', [[rail[0], r.yMin + 0.03, rail[2]], [rail[0], r.yMax - 0.03, rail[2]]], 0.006, 6, true, true);
    }
    if (c.filter === 'paper' || c.filter === 'foam') {
      let zt = -1;
      let xs = 0;
      for (const t of tops) { zt = Math.max(zt, t[2]); xs += t[0]; }
      xs /= tops.length;
      const lo = Math.min(...tops.map((t) => t[0])), hi = Math.max(...tops.map((t) => t[0]));
      k.box('intake', 'trim_black', [lo - 0.05, yMinAll + 0.0, zt + 0.01], [hi + 0.05, yMaxAll, zt + 0.06]);
      void xs;
    }
    intakeTop = Math.max(...tops.map((t) => t[2])) + (c.filter === 'paper' || c.filter === 'foam' ? 0.06 : 0);
    throttleIn = [plenumC[0], yMinAll - 0.02, intakeTop];
  }
  // air filter ahead of the throttle (non-ITB, non-carb, no blower => open or boxed inlet)
  const needsFilterAtThrottle = c.intake === 'single' && !blowerOnTop;

  // ============================================================== SUPERCHARGER
  let blowerInlet: V3 | null = null;
  if (blowerOnTop) {
    const bl = Math.sqrt(c.blowerL);
    const Lb = 0.22 + 0.06 * bl, Wb = 0.2 + 0.06 * bl, Hb = 0.1 + 0.03 * bl;
    const zBase = rowsN > 1 ? plenumC[2] - rp * 0.4 : plenumC[2] - 0.02;
    const cx = rowsN > 1 ? 0 : plenumC[0];
    const yb = yMid;
    // manifold under it
    if (rowsN > 1) {
      for (const r of rows) {
        for (const q of r.row.cyls) {
          const p0 = r.at(r.sI * r.bw / 2, q.y, r.axPort);
          const pa = add(p0, mul(r.lr, r.sI * 0.03));
          k.tube('intake', 'engine_cover', smoothPath([p0, pa, [cx + (p0[0] < 0 ? -0.05 : 0.05), q.y, zBase + 0.0]], 3), 0.018, 8, true, true);
        }
      }
      k.box('intake', 'engine_cover', [cx - 0.07, yMinAll + 0.01, zBase - 0.03], [cx + 0.07, yMaxAll - 0.01, zBase + 0.01]);
    } else {
      for (const q of rows[0].row.cyls) {
        const r = rows[0];
        const p0 = r.at(r.sI * r.bw / 2, q.y, r.axPort);
        k.tube('intake', 'engine_cover', smoothPath([p0, add(p0, mul(r.lr, r.sI * 0.04)), [cx, q.y, zBase]], 4), 0.018, 8, true, true);
      }
    }
    const zc2 = zBase + 0.01 + Hb / 2;
    k.box('blower', 'engine_block', [cx - Wb / 2, yb - Lb / 2, zc2 - Hb / 2], [cx + Wb / 2, yb + Lb / 2, zc2 + Hb / 2]);
    if (c.scType === 'twinscrew') {
      // two rotor bulges and ribs
      for (const s of [-1, 1]) k.cylC('blower', 'engine_block', [cx + s * Wb * 0.2, yb, zc2 + Hb * 0.35], EY, Wb * 0.26, Lb * 0.98, 16);
      for (let i = 0; i < 7; i++) k.box('blower', 'engine_block', [cx - Wb / 2 - 0.004, yb - Lb / 2 + 0.02 + i * ((Lb - 0.04) / 6) - 0.004, zc2 - Hb * 0.3], [cx + Wb / 2 + 0.004, yb - Lb / 2 + 0.02 + i * ((Lb - 0.04) / 6) + 0.004, zc2 + Hb * 0.4]);
    } else {
      // Roots: two lobes under a ribbed top and big end caps
      for (const s of [-1, 1]) k.cylC('blower', 'engine_block', [cx + s * Wb * 0.2, yb, zc2 + Hb * 0.32], EY, Wb * 0.24, Lb * 0.96, 16);
      k.box('blower', 'engine_cover', [cx - Wb * 0.46, yb - Lb * 0.46, zc2 + Hb * 0.5], [cx + Wb * 0.46, yb + Lb * 0.46, zc2 + Hb * 0.5 + 0.012]);
      k.box('blower', 'engine_block', [cx - Wb / 2, yb - Lb / 2 - 0.03, zc2 - Hb / 2], [cx + Wb / 2, yb - Lb / 2, zc2 + Hb / 2 - 0.02]);
      k.box('blower', 'engine_block', [cx - Wb / 2, yb + Lb / 2, zc2 - Hb / 2], [cx + Wb / 2, yb + Lb / 2 + 0.03, zc2 + Hb / 2 - 0.02]);
    }
    // inlet snout and throttle at the front, drive shaft to the belt plane
    const snoutZ = zc2 + Hb * 0.35;
    k.cyl('blower', 'metal_bare', [cx, yb - Lb / 2 - 0.03, snoutZ], [cx, yb - Lb / 2 - 0.09, snoutZ], Wb * 0.2, 0.045, 16);
    k.cylC('blower', 'trim_black', [cx, yb - Lb / 2 - 0.07, snoutZ], [1, 0, 0], 0.007, 0.1, 6);
    blowerInlet = [cx, yb - Lb / 2 - 0.09, snoutZ];
    throttleIn = blowerInlet;
    intakeTop = zc2 + Hb / 2 + 0.012;
    if (drivePulleys.blower) {
      const bp = drivePulleys.blower;
      k.cyl('blower', 'metal_bare', [cx, yPlane + 0.014, bp.z], [cx, yb - Lb / 2 - 0.03, Math.min(bp.z, zc2 + Hb * 0.1)], bp.r * 0.3, bp.r * 0.3, 8);
    }
  }
  if (c.scType === 'centrifugal') {
    const sp = drivePulleys.side!;
    const s = c.turboD / 0.05;
    const Rv = 0.07 * s;
    const cC: V3 = [sp.x, yPlane - 0.05, sp.z + 0.02];
    k.cylC('blower', 'engine_block', cC, EY, Rv * 0.75, 0.05, 18);
    k.scroll('blower', 'metal_bare', cC, EY, Rv * 0.42, Rv * 0.95, 0.04 * s, 8, 18, 1.3);
    k.cyl('blower', 'metal_bare', [cC[0], cC[1] - 0.025, cC[2]], [cC[0], cC[1] - 0.12, cC[2]], Rv * 0.42, Rv * 0.36, 14);
    k.cyl('blower', 'metal_bare', [sp.x, yPlane + 0.014, sp.z], [cC[0], cC[1] + 0.025, cC[2]], 0.012, 0.012, 8);
    const out: V3 = [cC[0], cC[1], cC[2] + Rv];
    const pts = smoothPath([out, [out[0], out[1], out[2] + 0.05], [out[0] * 0.5, yPlane, out[2] + 0.1], [throttleIn[0], throttleIn[1] - 0.03, throttleIn[2] + 0.02]], 4);
    k.tube('charge', 'metal_bare', pts, 0.026, 10, true, true);
    k.cyl('blower', 'metal_bare', [cC[0], cC[1], cC[2] + Rv * 0.9], [cC[0], cC[1], cC[2] + Rv + 0.03], 0.026, 0.026, 10);
    throttleIn = add(throttleIn, [0, -0.0, 0]);
  }

  // ============================================================== EXHAUST + TURBOS
  const scales = turboScales(c);
  const turboCount = scales.length + (c.asp === 'quad_turbo' ? 4 - scales.length : 0);
  const turboList: { centre: V3; s: number }[] = [];
  const pipeEnd = yMaxAll + 0.125 + (c.cats > 0 ? 0.0 : 0);
  const exhR = Math.max(0.016, c.exhD / 2);
  const priR = c.manifold === 'cast' ? Math.max(0.012, Math.min(0.03, c.exhD * 0.36)) : c.x.primaryD / 2;
  const manifold = c.manifold;
  const primaryScale = c.manifold === 'cast' ? 1 : c.x.primaryL / 0.55;
  const cLat = ({ cast: 0.07, short: 0.11, long: 0.15, equal: 0.15 }[manifold] ?? 0.1) * primaryScale;
  const cDrop = ({ cast: 0.0, short: 0.07, long: 0.13, equal: 0.12 }[manifold] ?? 0.06) * primaryScale;
  const cY = { cast: 0.05, short: 0.08, long: 0.14, equal: 0.14 }[manifold] ?? 0.08;
  const turbosPerRow = turboCount === 0 ? 0 : rowsN > 1 ? (turboCount >= rowsN ? Math.ceil(turboCount / rowsN) : 1) : turboCount;
  const stacked = c.asp === 'sequential' || c.asp === 'compound';
  const downpipeEnds: V3[] = [];
  const compOuts: { out: V3; s: number }[] = [];
  const collectors: V3[] = [];
  let turboIdx = 0;
  for (const r of rows) {
    const sorted = r.row.cyls.slice().sort((a, b) => a.y - b.y);
    const groups: typeof sorted[] = [];
    if (turboCount > 0 && !stacked && turbosPerRow > 1) {
      const per = Math.ceil(sorted.length / turbosPerRow);
      for (let i = 0; i < sorted.length; i += per) groups.push(sorted.slice(i, i + per));
    } else groups.push(sorted);
    for (const grp of groups) {
      const d = mul(r.lr, r.sE);
      const yMaxG = grp[grp.length - 1].y;
      const C = r.at(r.sE * (r.bw / 2 + cLat), yMaxG + cY, r.axPort - cDrop);
      const portAt = (q: { y: number; lat: number }): V3 => r.at(r.sE * (r.bw / 2), q.y + 0, r.axPort);
      if (manifold === 'cast') {
        const logC0 = r.at(r.sE * (r.bw / 2 + 0.05), grp[0].y, r.axPort);
        const logC1 = r.at(r.sE * (r.bw / 2 + 0.05), yMaxG + cY, r.axPort - cDrop * 0);
        k.box('exhaust', 'exhaust', [Math.min(logC0[0], logC1[0]) - 0.03, logC0[1] - 0.03, logC0[2] - 0.035], [Math.max(logC0[0], logC1[0]) + 0.03, logC1[1], logC0[2] + 0.035]);
        for (const q of grp) {
          const p0 = portAt(q);
          k.cyl('exhaust', 'exhaust', p0, add(p0, mul(d, 0.055)), 0.026, 0.024, 8);
          k.cylC('exhaust', 'exhaust', p0, d, 0.034, 0.012, 8);
        }
      } else {
        const equalPairs = c.x.collector !== '4_1' && grp.length > 2;
        const mids: V3[] = [];
        if (equalPairs) {
          for (let i = 0; i < grp.length; i += 2) {
            const paired = c.x.collector === 'tri_y' ? [...grp.filter((_, j) => j % 2 === 0), ...grp.filter((_, j) => j % 2 !== 0)] : grp;
            const a = paired[i], b = paired[Math.min(grp.length - 1, i + 1)];
            const M = r.at(r.sE * (r.bw / 2 + cLat * 0.6), b.y + 0.06, r.axPort - cDrop * 0.6);
            for (const q of i + 1 < grp.length ? [a, b] : [a]) {
              const p0 = portAt(q);
              const pts = bezier(p0, add(p0, mul(d, 0.05)), sub(M, [0, 0.04, 0]), M, 8);
              k.tube('exhaust', 'exhaust', pts, priR, tubeSeg, true, false);
              k.cylC('exhaust', 'exhaust', p0, d, priR * 1.5, 0.01, 8);
            }
            const pts2 = bezier(M, add(M, [0, 0.05, 0]), sub(C, [0, 0.05, 0]), C, 8);
            k.tube('exhaust', 'exhaust', pts2, priR * 1.3, tubeSeg, false, false);
            mids.push(M);
          }
        } else {
          for (const q of grp) {
            const p0 = portAt(q);
            const reach = Math.max(0.06, C[1] - p0[1]);
            const pts = bezier(p0, add(p0, mul(d, 0.05 + cLat * 0.4)), sub(C, [0, reach * 0.5, 0]), C, 9);
            k.tube('exhaust', 'exhaust', pts, priR, tubeSeg, true, false);
            k.cylC('exhaust', 'exhaust', p0, d, priR * 1.5, 0.01, 8);
          }
        }
      }
      // collector
      const Cend = add(C, [0, 0.07, 0]);
      k.cyl('exhaust', 'exhaust', add(C, [0, -0.03, 0]), Cend, Math.max(priR * 1.8, exhR * 0.9), exhR, 10, true);
      collectors.push(C);
      // turbo or open pipe
      if (turboCount > 0 && (turbosPerRow > 0)) {
        const stackedHere = stacked ? 2 : 1;
        const singleOnMulti = rowsN > 1 && turboCount < rowsN;
        if (singleOnMulti && r.idx > 0) {
          // crossover pipe from this bank's collector over the rear of the block to the first turbo
          const target = turboList[0];
          if (target) {
            const top = zc + flyR + 0.04;
            const pts = smoothPath([Cend, add(Cend, [0, 0.03, 0.06]), [Cend[0] * 0.6, yMaxAll + 0.05, top], [target.centre[0] * 0.25, yMaxAll + 0.05, top], [target.centre[0] * 0.5 + target.centre[0] * 0, target.centre[1], target.centre[2] + 0.05 * target.s]], 4);
            k.tube('exhaust', 'exhaust', pts, exhR * 0.9, 10, true, true);
          }
        } else {
          for (let t = 0; t < stackedHere && turboIdx < Math.max(turboCount, scales.length); t++) {
            const s = scales[t + (stacked ? 0 : 0)] ?? scales[0] ?? 1;
            const sUse = stacked ? scales[t] : scales[Math.min(turboIdx, scales.length - 1)] ?? scales[0] ?? 1;
            void s;
            const tc: V3 = add(C, [d[0] * (0.05 + 0.045 * sUse), 0.03 * sUse + t * 0.0, d[2] * (0.05 + 0.045 * sUse)]);
            const centre: V3 = stacked && t === 1 ? add(tc, [d[0] * 0.02, 0.19 * sUse, 0]) : tc;
            // inlet runner into the turbine
            k.cyl('turbo', 'exhaust', add(C, [0, 0.02, 0]), centre, exhR * 0.85, 0.032 * sUse, 10, true);
            if (stacked && t === 1) {
              const prev = turboList[turboList.length - 1];
              k.tube('turbo', 'exhaust', smoothPath([add(prev.centre, [0, 0.07 * prev.s, 0]), add(prev.centre, [d[0] * 0.05, 0.12 * prev.s, 0.04]), centre], 4), 0.02 * sUse, 8, true, true);
            }
            const info = turbo(k, centre, sUse, d, !stacked || t === 1, pipeEnd);
            turboList.push({ centre, s: sUse });
            compOuts.push({ out: info.compOut, s: sUse });
            downpipeEnds.push(info.downEnd);
            turboIdx++;
          }
        }
      } else {
        // open exhaust: collector pipe down and back
        const z1 = Math.max(exhR + 0.01, zc - crankHalf * 1.3);
        const xo = Cend[0] * 0.78;
        const pts = smoothPath([Cend, add(Cend, [0, 0.04, 0]), [xo, Cend[1] + 0.1, (Cend[2] + z1) / 2 + 0.02], [xo * 0.9, pipeEnd, z1]], 5);
        k.tube('exhaust', 'exhaust', pts, exhR, 12, false, c.cats === 0);
        downpipeEnds.push(pts[pts.length - 1]);
      }
    }
  }
  // catalytic converters
  for (let i = 0; i < (c.x.catType === 'none' ? 0 : c.cats) && downpipeEnds.length > 0; i++) {
    for (const e of downpipeEnds.slice(0, 2)) {
      const a: V3 = [e[0], e[1] + i * 0.14, e[2]];
      k.cyl('exhaust', 'exhaust', a, add(a, [0, 0.12, 0]), exhR * (c.x.catType === 'high_flow' ? 1.4 : 1.7), exhR * (c.x.catType === 'high_flow' ? 1.4 : 1.7), 14, true);
      k.cyl('exhaust', 'metal_bare', add(a, [0, 0.003, 0]), add(a, [0, 0.0031, 0]), exhR * 1.7, exhR * 1.7, 4, false);
    }
  }

  // ============================================================== CHARGE AIR PLUMBING
  const ic = c.ic;
  if (turboCount > 0 && compOuts.length > 0 || c.scType === 'centrifugal' && false) {
    const sizeK = Math.sqrt(c.icSize);
    if (ic === 'air_air') {
      const Wic = 0.3 + 0.2 * sizeK, Hic = 0.11 + 0.1 * sizeK, Tic = 0.05;
      const yIc = yPlane - 0.09 - Tic / 2;
      const zIc = zc + 0.05;
      k.box('charge', 'trim_black', [-Wic / 2, yIc - Tic / 2, zIc - Hic / 2], [Wic / 2, yIc + Tic / 2, zIc + Hic / 2]);
      for (let i = 1; i < 12; i++) k.box('charge', 'metal_bare', [-Wic / 2 + (i * Wic) / 12 - 0.0015, yIc - Tic / 2 - 0.002, zIc - Hic / 2], [-Wic / 2 + (i * Wic) / 12 + 0.0015, yIc + Tic / 2 + 0.002, zIc + Hic / 2]);
      for (const s of [-1, 1]) {
        k.box('charge', 'metal_bare', [s * Wic / 2 - (s > 0 ? 0 : 0.035), yIc - Tic / 2 - 0.005, zIc - Hic / 2 - 0.004], [s * Wic / 2 + (s > 0 ? 0.035 : 0), yIc + Tic / 2 + 0.005, zIc + Hic / 2 + 0.004]);
      }
      const tankSideIn = Math.sign(compOuts[0].out[0] || -1) || -1;
      // pipes: every compressor to the inlet tank, outlet tank to the throttle
      for (const co of compOuts) {
        const A = add(co.out, [0, 0, 0.03 * co.s]);
        const up = Math.max(A[2] + 0.04, zc + 0.12);
        const xT = tankSideIn * (Wic / 2 + 0.02);
        const pts = smoothPath([A, [A[0], A[1], up], [lerp([A[0], 0, 0], [xT, 0, 0], 0.6)[0], A[1] - 0.04, up], [xT, yIc + 0.06, zIc + Hic / 2 - 0.0], [xT, yIc, zIc + Hic / 2 - 0.0]], 4);
        k.tube('charge', 'metal_bare', pts, 0.022 * Math.sqrt(co.s) * Math.cbrt(c.x.chargeVolume / 3), 10, true, true);
        k.cyl('charge', 'rubber', A, add(A, [0, 0, 0.018]), 0.026 * Math.sqrt(co.s), 0.026 * Math.sqrt(co.s), 10);
      }
      const xO = -tankSideIn * (Wic / 2 + 0.02);
      const zTop = Math.max(zIc + Hic / 2 + 0.03, intakeTop + 0.02);
      const pts2 = smoothPath([[xO, yIc, zIc + Hic / 2], [xO, yIc + 0.04, zTop], [throttleIn[0] * 0.5 + xO * 0.5, throttleIn[1] - 0.12, zTop], [throttleIn[0], throttleIn[1] - 0.05, Math.max(zTop - 0.02, throttleIn[2])], throttleIn], 4);
      k.tube('charge', 'metal_bare', pts2, 0.026 * Math.pow(c.x.chargeVolume / 3, 0.25), 10, true, true);
      k.cyl('charge', 'rubber', add(throttleIn, [0, -0.01, 0]), add(throttleIn, [0, -0.035, 0]), 0.034, 0.034, 10);
      if (c.bov) k.cyl('charge', 'trim_chrome', [throttleIn[0], throttleIn[1] - 0.12, zTop], [throttleIn[0], throttleIn[1] - 0.12, zTop + 0.07], 0.016, 0.02, 10);
    } else {
      // water-to-air box on top of the engine, or none
      const Lic = 0.2 + 0.16 * Math.sqrt(c.icSize), Wic = 0.16 + 0.08 * Math.sqrt(c.icSize), Hic = 0.07;
      const zT = ic === 'water_air' ? intakeTop + 0.015 : intakeTop;
      const cx = rowsN > 1 ? 0 : plenumC[0];
      if (ic === 'water_air') {
        k.box('charge', 'metal_bare', [cx - Wic / 2, yMid - Lic / 2, zT], [cx + Wic / 2, yMid + Lic / 2, zT + Hic]);
        for (let i = 0; i < 8; i++) k.box('charge', 'trim_black', [cx - Wic / 2 - 0.002, yMid - Lic / 2 + 0.02 + (i * (Lic - 0.04)) / 7 - 0.004, zT + 0.01], [cx + Wic / 2 + 0.002, yMid - Lic / 2 + 0.02 + (i * (Lic - 0.04)) / 7 + 0.004, zT + Hic - 0.01]);
        // coolant pump / reservoir
        k.cylC('charge', 'metal_bare', [cx + Wic / 2 + 0.04, yMid - Lic / 2 + 0.03, zT + 0.04], [0, 0, 1], 0.035, 0.08, 12);
        for (const co of compOuts) {
          const A = add(co.out, [0, 0, 0.03 * co.s]);
          const zH = zT + Hic / 2;
          const pts = smoothPath([A, [A[0], A[1], A[2] + 0.06], [A[0] * 0.5 + cx * 0.5, A[1] - 0.06, zH + 0.02], [cx + Wic / 2 + 0.0, yMid + Lic / 2 - 0.03, zH]], 4);
          k.tube('charge', 'metal_bare', pts, 0.022 * Math.sqrt(co.s) * Math.cbrt(c.x.chargeVolume / 3), 10, true, true);
        }
        const pts2 = smoothPath([[cx - Wic / 2, yMid - Lic / 2 + 0.02, zT + Hic / 2], [cx - Wic / 2 - 0.02, yMid - Lic / 2 - 0.03, zT + Hic / 2 + 0.0], [throttleIn[0], throttleIn[1] - 0.02, Math.max(throttleIn[2], zT + Hic / 2)], throttleIn], 4);
        k.tube('charge', 'metal_bare', pts2, 0.026 * Math.pow(c.x.chargeVolume / 3, 0.25), 10, true, true);
        if (c.bov) k.cyl('charge', 'trim_chrome', [throttleIn[0], throttleIn[1] - 0.03, throttleIn[2]], [throttleIn[0], throttleIn[1] - 0.03, throttleIn[2] + 0.07], 0.016, 0.02, 10);
      } else {
        for (const co of compOuts) {
          const A = add(co.out, [0, 0, 0.03 * co.s]);
          const pts = smoothPath([A, [A[0], A[1], A[2] + 0.08], [A[0] * 0.5, A[1] - 0.15, A[2] + 0.1], [throttleIn[0], throttleIn[1] - 0.04, Math.max(throttleIn[2], A[2])], throttleIn], 4);
          k.tube('charge', 'metal_bare', pts, 0.024 * Math.sqrt(co.s), 10, true, true);
        }
        if (c.bov) k.cyl('charge', 'trim_chrome', [throttleIn[0], throttleIn[1] - 0.03, throttleIn[2]], [throttleIn[0], throttleIn[1] - 0.03, throttleIn[2] + 0.07], 0.016, 0.02, 10);
      }
    }
  } else if (c.scType === 'centrifugal' || blowerOnTop) {
    // charge cooling for superchargers: a heat exchanger beside/over the blower
    if (ic === 'water_air' && blowerOnTop) {
      const zT = intakeTop;
      k.box('charge', 'metal_bare', [throttleIn[0] - 0.09 * Math.sqrt(c.icSize), yMid - 0.09 * Math.sqrt(c.icSize), zT], [throttleIn[0] + 0.09 * Math.sqrt(c.icSize), yMid + 0.09 * Math.sqrt(c.icSize), zT + 0.04]);
    } else if (ic === 'air_air') {
      const Wic = 0.3 + 0.2 * Math.sqrt(c.icSize), Hic = 0.11 + 0.1 * Math.sqrt(c.icSize), Tic = 0.05;
      const yIc = yPlane - 0.09 - Tic / 2 - (c.scType === 'centrifugal' ? 0.1 : 0);
      const zIc = zc + 0.05;
      k.box('charge', 'trim_black', [-Wic / 2, yIc - Tic / 2, zIc - Hic / 2], [Wic / 2, yIc + Tic / 2, zIc + Hic / 2]);
      for (const s of [-1, 1]) k.box('charge', 'metal_bare', [s * Wic / 2 - (s > 0 ? 0 : 0.035), yIc - Tic / 2 - 0.005, zIc - Hic / 2 - 0.004], [s * Wic / 2 + (s > 0 ? 0.035 : 0), yIc + Tic / 2 + 0.005, zIc + Hic / 2 + 0.004]);
    }
  }

  // ============================================================== AIR FILTER AT THE INLET
  {
    const base = throttleIn;
    const filterAt = (p: V3, dir: V3): void => {
      // dir points away from the engine along the inlet pipe
      const f = c.filter;
      const pipeR = 0.034;
      if (f === 'paper' || f === 'foam') {
        const q = add(p, mul(dir, 0.09));
        k.cyl('intake', 'rubber', p, q, pipeR, pipeR, 12);
        const w = f === 'paper' ? 0.15 : 0.13;
        k.box('intake', 'trim_black', [q[0] - w / 2, q[1], q[2] - 0.05], [q[0] + w / 2, q[1] - (f === 'paper' ? 0.14 : 0.09), q[2] + 0.05 + (f === 'paper' ? 0.02 : 0)]);
      } else if (f === 'cone') {
        k.cyl('intake', 'metal_bare', p, add(p, mul(dir, 0.04)), pipeR, pipeR, 12);
        k.cyl('intake', 'trim_chrome', add(p, mul(dir, 0.04)), add(p, mul(dir, 0.16)), 0.045, 0.075, 18);
        k.cyl('intake', 'trim_black', add(p, mul(dir, 0.16)), add(p, mul(dir, 0.17)), 0.07, 0.07, 18);
      } else {
        k.cyl('intake', 'trim_chrome', p, add(p, mul(dir, 0.05)), pipeR, pipeR * 1.7, 14);
      }
    };
    if (needsFilterAtThrottle && !(turboCount > 0 && ic !== 'none' && false)) {
      if (turboCount > 0) {
        // the filter feeds the compressor inlets instead
      } else filterAt(base, [0, -1, 0]);
    }
    if (blowerOnTop && c.scType) filterAt(throttleIn, [0, -1, 0]);
    if (turboCount > 0 && turboList.length) {
      for (const t of turboList.slice(0, 4)) {
        const comp: V3 = [t.centre[0], t.centre[1] - 0.095 * t.s - 0.062 * t.s - 0.012 * t.s, t.centre[2]];
        if (c.filter === 'cone' || c.filter === 'none') {
          const q = comp;
          if (c.filter === 'cone') k.cyl('intake', 'trim_chrome', q, add(q, [0, -0.06, 0]), 0.045 * t.s, 0.065 * t.s, 16);
          else k.cyl('intake', 'trim_chrome', q, add(q, [0, -0.03, 0]), 0.03 * t.s, 0.04 * t.s, 12);
        } else {
          const q = comp;
          k.cyl('intake', 'rubber', q, add(q, [0, -0.07, 0.0]), 0.03 * t.s, 0.03 * t.s, 10);
          k.box('intake', 'trim_black', [q[0] - 0.07, q[1] - 0.17, q[2] - 0.05], [q[0] + 0.07, q[1] - 0.07, q[2] + 0.07]);
        }
      }
    }
    if (c.scType === 'centrifugal') {
      // already has its own inlet
    }
  }
  void nCyl; void lerp; void cross;

  // ============================================================== CUSTOM HARDWARE
  if (c.x.dualPlane) k.box('dual_plane', 'engine_cover', [plenumC[0] - 0.006, yMinAll, plenumC[2] - rp], [plenumC[0] + 0.006, yMaxAll, plenumC[2] + rp + 0.02]);
  if (c.x.coldAir) k.tube('cold_air', 'trim_black', [throttleIn, add(throttleIn, [0, -0.08, -0.04]), add(throttleIn, [0, -0.16, -0.04])], 0.04, 10, false, false);
  if (rowsN > 1 && c.x.crossover !== 'none' && downpipeEnds.length >= 2) {
    const a = downpipeEnds[0], b = downpipeEnds[1];
    if (c.x.crossover === 'h_pipe') k.tube('h_pipe', 'exhaust', [a, b], exhR * 0.65, 10, true, true);
    else {
      const mid = lerp(a, b, 0.5);
      k.tube('x_pipe', 'exhaust', [a, mid, add(b, [0, 0.10, 0])], exhR, 10, true, true);
      k.tube('x_pipe', 'exhaust', [b, mid, add(a, [0, 0.10, 0])], exhR, 10, true, true);
    }
  }
  if (c.lube === 'dry') {
    const pump: V3 = [caseHW + 0.055, yMinAll + 0.05, zc - 0.04];
    k.cylC('dry_sump_pump', 'metal_bare', pump, EY, 0.032, 0.15, 12);
    k.cylC('dry_sump_pump', 'trim_black', [pump[0], yPlane, pump[2]], EY, 0.028, 0.025, 12);
    k.tube('dry_sump_line', 'rubber', [pump, [pump[0] + 0.05, pump[1] + 0.1, pump[2]], [caseHW, yMid, panDepth]], 0.01, 8, true, true);
  }
  if (c.x.oilCooler) {
    const a: V3 = [-0.13, yPlane - 0.04, zc + 0.17];
    k.box('oil_cooler', 'metal_bare', a, add(a, [0.26, 0.035, 0.09]));
    for (let i = 0; i < 7; i++) k.box('oil_cooler', 'trim_black', add(a, [0, -0.003, i * 0.012]), add(a, [0.26, 0, i * 0.012 + 0.006]));
    k.tube('oil_cooler_line', 'rubber', [add(a, [0.25, 0.015, 0.025]), [caseHW + 0.04, yMinAll, zc + 0.02], [caseHW, yMid, panDepth + 0.04]], 0.008, 8, true, true);
  }
  if (c.x.dualPlane) k.box('dual_plane', 'engine_cover', add(plenumC, [-rp, -0.008, -rp]), add(plenumC, [rp, 0.008, rp]));
  if (c.x.coldAir) k.tube('cold_air_duct', 'trim_black', [throttleIn, add(throttleIn, [0.08, -0.06, 0]), add(throttleIn, [0.1, -0.18, -0.05])], 0.035, 10, true, true);
  if (c.x.nitrous !== 'none') {
    const radius = 0.045 * Math.cbrt(c.x.bottleKg / 4.5);
    const bottle: V3 = [caseHW + 0.1 + radius, yMid, zc + 0.02];
    const half = 0.12 * Math.cbrt(c.x.bottleKg / 4.5);
    k.cyl('nitrous_bottle', 'engine_cover', add(bottle, [0, -half, 0]), add(bottle, [0, half, 0]), radius, radius, 18);
    k.cyl('nitrous_bottle', 'metal_bare', add(bottle, [0, -half - 0.025, 0]), add(bottle, [0, -half, 0]), radius * 0.3, radius, 14);
    const valve = add(bottle, [0, -half - 0.04, 0]);
    k.cylC('nitrous_valve', 'metal_bare', valve, [1, 0, 0], 0.012, 0.04, 8);
    const solenoid: V3 = add(plenumC, [0.07, -0.05, rp + 0.035]);
    const lines = c.x.nitrous === 'dry' ? 1 : 2;
    for (let i = 0; i < lines; i++) {
      const sol = add(solenoid, [0, i * 0.05, 0]);
      k.cylC('nitrous_solenoid', 'metal_bare', sol, [0, 0, 1], 0.018, 0.04, 10);
      k.tube('nitrous_line', i === 0 ? 'metal_bare' : 'rubber', [valve, add(valve, [0, -0.04, 0.12]), sol], 0.004, 6, true, true);
      if (c.x.nitrous === 'direct_port') {
        for (const r of rows) for (const q of r.row.cyls) {
          const nozzle = r.at(r.sI * (r.bw / 2 + 0.025), q.y, r.axPort + 0.025);
          k.tube('nitrous_port_line', 'metal_bare', [sol, add(sol, [0, q.y - yMid, 0.015]), nozzle], 0.0025, 6, true, true);
        }
      } else k.tube('nitrous_nozzle', 'metal_bare', [sol, add(throttleIn, [0, 0.02, 0])], 0.003, 6, true, true);
    }
  }
  if (c.x.vgt && c.turbos) for (const t of turboList) {
    k.cylC('vgt_actuator', 'metal_bare', add(t.centre, [0.035, 0.02, 0.055]), EY, 0.024, 0.04, 10);
    k.cyl('vgt_actuator', 'metal_bare', add(t.centre, [0.035, 0.02, 0.055]), add(t.centre, [0, 0, 0.025]), 0.004, 0.004, 6);
  }
  if (c.fuel.diesel && c.x.egr > 0) {
    const egr = add(plenumC, [-0.07, 0.04, 0.02]);
    k.box('egr_cooler', 'metal_bare', add(egr, [-0.025, -0.07, -0.025]), add(egr, [0.025, 0.07, 0.025]));
    if (collectors.length) k.tube('egr_pipe', 'exhaust', [collectors[0], add(egr, [0, 0.08, 0.03]), egr], 0.012, 8, true, true);
  }
  if (!c.fuel.diesel && c.x.coil !== 'coil_on_plug') {
    const coil: V3 = [caseHW * 0.7, yMinAll + 0.03, zc + 0.12];
    if (c.x.coil === 'distributor') k.cylC('distributor', 'trim_black', coil, [0, 0, 1], 0.033, 0.06, 12);
    else k.box('coil_pack', 'trim_black', add(coil, [-0.03, -0.035, -0.02]), add(coil, [0.03, 0.035, 0.02]));
    for (const r of rows) for (const q of r.row.cyls) {
      const plug = r.at(q.lat, q.y, r.deck + r.headH + 0.04);
      k.tube('ignition_lead', 'rubber', [coil, add(coil, [0.03, q.y - coil[1], 0.06]), plug], 0.003, 6, true, true);
    }
  }
  if (c.fuelSys !== 'carb') {
    const count = c.x.injectorCount > 0 ? Math.round(c.x.injectorCount) : c.cyl * (rotary ? 2 : 1);
    for (let i = 0; i < count; i++) {
      const r = rows[i % rows.length];
      const y = r.yMin + (r.yMax - r.yMin) * (Math.floor(i / rows.length) + 0.5) / Math.ceil(count / rows.length);
      const injector = r.at(r.sI * (r.bw / 2 + 0.02), y, r.axPort + 0.025);
      k.cylC('injector', 'metal_bare', injector, r.ar, 0.008 * Math.cbrt(c.x.injectorSize / 700), 0.04, 8);
    }
  }
  if (c.fuel.diesel && c.x.dpf && downpipeEnds.length) {
    const end = downpipeEnds[0];
    k.cyl('dpf', 'exhaust', end, add(end, [0, 0.18, 0]), exhR * 1.8, exhR * 1.8, 14);
  }

  // ============================================================== FINISH
  let meshes = k.finish();
  const b = bounds(meshes);
  const shift: V3 = [-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2, -b.min[2]];
  for (const m of meshes) {
    const p = m.positions;
    for (let i = 0; i < p.length; i += 3) {
      p[i] += shift[0];
      p[i + 1] += shift[1];
      p[i + 2] += shift[2];
    }
  }
  const b2 = bounds(meshes);
  const size: V3 = [b2.max[0] - b2.min[0], b2.max[1] - b2.min[1], b2.max[2] - b2.min[2]];
  meshes = meshes.map((m) => ({ ...m, name: `engine_${m.name}` }));
  let triangles = 0;
  for (const m of meshes) triangles += m.indices.length / 3;
  drivePulleys.blower = null;
  drivePulleys.side = null;
  return { meshes, size: [round(size[0]), round(size[1]), round(size[2])], triangles };
}

const round = (x: number): number => Math.round(x * 10000) / 10000;
const drivePulleys: { blower: { x: number; z: number; r: number } | null; side: { x: number; z: number; r: number } | null } = { blower: null, side: null };

/** Andrew's monotone chain, CCW. */
function convexHull(pts: [number, number][]): [number, number][] {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const crossP = (o: [number, number], a: [number, number], b: [number, number]): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const q of p) {
    while (lower.length >= 2 && crossP(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: [number, number][] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && crossP(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}
