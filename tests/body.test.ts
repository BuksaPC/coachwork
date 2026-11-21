import { describe, expect, it } from 'vitest';
import { BODY_TYPES, applyBrush, bodyParamDefs, bodyPreset, buildBody, defaultCuts, holeOutline, moveCagePoints, movePillar, pillarHandles, SCULPT_TOPOLOGY } from '../src/body';
import { createDefaultDesign } from '../src/core/pipeline';
import { assertValidMesh, type MeshData, type Vec3 } from '../src/core/mesh';
import type { BodyHole, CarDesign } from '../src/core/design';
import type { BodyResult } from '../src/core/contracts';
import { expandCuts } from '../src/body/panels';
import { tireDims } from '../src/core/wheels';

const design = (type: string, patch: Record<string, unknown> = {}): CarDesign => {
  const d = createDefaultDesign(type);
  return { ...d, body: { ...d.body, values: { ...d.body.values, ...patch } as CarDesign['body']['values'] } };
};

const cache = new Map<string, BodyResult>();
const built = (type: string) => {
  let b = cache.get(type);
  if (!b) {
    b = buildBody(design(type));
    cache.set(type, b);
  }
  return b;
};

const ALLOWED_PARTS = /^(body|glass|hood|trunk|roof|door_(FL|FR|RL|RR)|bumper_(F|R)|fender_(FL|FR|RL|RR))$/;

function triArea(m: MeshData): number {
  let a = 0;
  const p = m.positions,
    ix = m.indices;
  for (let i = 0; i < ix.length; i += 3) {
    const [o, q, r] = [ix[i] * 3, ix[i + 1] * 3, ix[i + 2] * 3];
    const ux = p[q] - p[o],
      uy = p[q + 1] - p[o + 1],
      uz = p[q + 2] - p[o + 2];
    const vx = p[r] - p[o],
      vy = p[r + 1] - p[o + 1],
      vz = p[r + 2] - p[o + 2];
    a += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  }
  return a;
}

/** Ray vs all triangles of the meshes: nearest hit distance or Infinity. */
function rayHit(meshes: MeshData[], o: Vec3, d: Vec3, maxT: number): number {
  let best = Infinity;
  for (const m of meshes) {
    const p = m.positions,
      ix = m.indices;
    for (let i = 0; i < ix.length; i += 3) {
      const a = ix[i] * 3,
        b = ix[i + 1] * 3,
        c = ix[i + 2] * 3;
      // cheap reject: triangle far from the ray segment start region
      const e1x = p[b] - p[a],
        e1y = p[b + 1] - p[a + 1],
        e1z = p[b + 2] - p[a + 2];
      const e2x = p[c] - p[a],
        e2y = p[c + 1] - p[a + 1],
        e2z = p[c + 2] - p[a + 2];
      const px = d[1] * e2z - d[2] * e2y,
        py = d[2] * e2x - d[0] * e2z,
        pz = d[0] * e2y - d[1] * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-14) continue;
      const inv = 1 / det;
      const sx = o[0] - p[a],
        sy = o[1] - p[a + 1],
        sz = o[2] - p[a + 2];
      const u = (sx * px + sy * py + sz * pz) * inv;
      if (u < -1e-6 || u > 1 + 1e-6) continue;
      const qx = sy * e1z - sz * e1y,
        qy = sz * e1x - sx * e1z,
        qz = sx * e1y - sy * e1x;
      const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
      if (v < -1e-6 || u + v > 1 + 1e-6) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (t > 0 && t < best && t < maxT) best = t;
    }
  }
  return best;
}

describe('body: parameters and presets', () => {
  it('has ~120 grouped sliders with unique ids and sane limits', () => {
    const ids = bodyParamDefs.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(105);
    for (const d of bodyParamDefs) {
      expect(d.group).toBeTruthy();
      if (d.kind === 'number') {
        expect(d.min).toBeLessThan(d.max);
        expect(d.default).toBeGreaterThanOrEqual(d.min);
        expect(d.default).toBeLessThanOrEqual(d.max);
      }
    }
    for (const g of ['Layout', 'Size', 'Nose', 'Cabin', 'Rear', 'Sides', 'Arches', 'Underbody', 'Details']) expect(bodyParamDefs.some((d) => d.group === g)).toBe(true);
  });

  it('presets only use known params within the hard limits', () => {
    for (const t of BODY_TYPES) {
      const p = bodyPreset(t.id);
      for (const [k, v] of Object.entries(p)) {
        const def = bodyParamDefs.find((d) => d.id === k);
        expect(def, `${t.id}: ${k}`).toBeTruthy();
        if (def?.kind === 'number') {
          if (def.auto && v === 'auto') continue;
          expect(v as number).toBeGreaterThanOrEqual(def.min);
          expect(v as number).toBeLessThanOrEqual(def.max);
        }
      }
    }
  });
});

describe('body: every body type builds a valid body', () => {
  for (const t of BODY_TYPES) {
    it(`${t.id}: valid meshes, parts, panels, no NaN`, () => {
      const b = built(t.id);
      expect(b.meshes.length).toBeGreaterThan(5);
      const names = b.meshes.map((m) => m.name);
      expect(new Set(names).size).toBe(names.length);
      for (const m of b.meshes) {
        assertValidMesh(m);
        expect(m.part).toMatch(ALLOWED_PARTS);
        expect(m.normals).toBeTruthy();
        expect(m.uvs).toBeTruthy();
        for (const x of m.normals as Float32Array) expect(Number.isFinite(x)).toBe(true);
      }
      expect(b.meshes.some((m) => m.name === 'body_shell' && m.material === 'paint')).toBe(true);
      expect(b.meshes.some((m) => m.material === 'glass')).toBe(true);
      // every panel has meshes with exactly its id as part, and its cut has the same id
      const cuts = defaultCuts(design(t.id));
      for (const p of b.panels) {
        expect(b.meshes.some((m) => m.part === p.id)).toBe(true);
        expect(cuts.some((c) => c.id === p.id)).toBe(true);
      }
      for (const c of cuts) expect(b.panels.some((p) => p.id === c.id)).toBe(!design(t.id).body.removedPanels.includes(c.id));
      expect(b.cage.positions.length).toBeGreaterThan(0);
      for (const x of b.cage.positions) expect(Number.isFinite(x)).toBe(true);
      expect(Math.max(...b.cage.edges)).toBeLessThan(b.cage.positions.length / 3);
    });
  }
});

describe('body: wheels', () => {
  for (const t of BODY_TYPES) {
    it(`${t.id}: wheels clear the body at ride height, with steering and bump`, () => {
      const d = design(t.id);
      const b = built(t.id);
      const L = b.surface.layout;
      expect(L.hubZFront).toBeCloseTo(tireDims(d.wheels, 'front').radius, 6);
      expect(L.hubZRear).toBeCloseTo(tireDims(d.wheels, 'rear').radius, 6);
      const wheels = [
        { x: L.trackFront / 2, y: L.frontAxleY, z: L.hubZFront, r: L.wheelRadiusFront, w: L.wheelWidthFront, steer: true },
        { x: L.trackRear / 2, y: L.rearAxleY, z: L.hubZRear, r: L.wheelRadiusRear, w: L.wheelWidthRear, steer: false }
      ];
      const cases: { steer: number; bump: number }[] = [
        { steer: 0, bump: 0 },
        { steer: 0, bump: 0.02 },
        { steer: 22, bump: 0 },
        { steer: -22, bump: 0 },
        { steer: 11, bump: 0 }
      ];
      let worst = Infinity;
      for (const m of b.meshes) {
        const p = m.positions;
        for (let i = 0; i < p.length; i += 3) {
          const x = Math.abs(p[i]),
            y = p[i + 1],
            z = p[i + 2];
          for (const w of wheels)
            for (const c of cases) {
              if (c.steer && !w.steer) continue;
              // into the (possibly steered) wheel frame
              const a = (c.steer * Math.PI) / 180;
              const dx = x - w.x,
                dy = y - w.y;
              const lx = dx * Math.cos(a) + dy * Math.sin(a),
                ly = -dx * Math.sin(a) + dy * Math.cos(a);
              const lz = z - (w.z + c.bump);
              if (Math.abs(lx) > w.w / 2) continue;
              worst = Math.min(worst, Math.hypot(ly, lz) - w.r);
            }
        }
      }
      expect(worst, `closest body point inside/near a tyre: ${worst}`).toBeGreaterThan(0);
    });
  }

  it('wheels are visible through open arches from the side', () => {
    for (const t of ['coupe', 'sedan', 'suv', 'pickup']) {
      const b = built(t);
      const L = b.surface.layout;
      // a ray from the side at the hub must hit the tyre region before any body skin
      const hit = b.surface.raycast([3, L.frontAxleY, L.hubZFront], [-1, 0, 0]);
      // the surface ray (outer skin incl. wheel well liner) hits only behind the tyre outer face
      const tyreOuter = L.trackFront / 2 + L.wheelWidthFront / 2;
      expect(hit === null || hit.position[0] < tyreOuter - 0.02, `${t}: ${hit?.position}`).toBe(true);
    }
  });
});

describe('body: closed skin and symmetry', () => {
  it('has no see-through holes: rays toward the skin from outside always stop near it', () => {
    for (const t of ['coupe', 'hatchback', 'pickup', 'convertible']) {
      const b = built(t);
      const skin = b.meshes;
      let checked = 0;
      for (let iu = 1; iu < 24; iu++)
        for (let iv = 0; iv < 24; iv++) {
          const u = iu / 24,
            v = 0.1 + (0.8 * iv) / 23;
          const sp = b.surface.pointAt(u, v);
          const n = sp.normal;
          if (n[2] < -0.3) continue;
          const o: Vec3 = [sp.position[0] + n[0] * 0.6, sp.position[1] + n[1] * 0.6, sp.position[2] + n[2] * 0.6];
          const d: Vec3 = [-n[0], -n[1], -n[2]];
          const tHit = rayHit(skin, o, d, 2);
          // allow the panel-gap floor and glass inset: <= 0.6 + 4 cm
          expect(tHit, `${t} u=${u.toFixed(2)} v=${v.toFixed(2)}`).toBeLessThan(0.64);
          checked++;
        }
      expect(checked).toBeGreaterThan(200);
    }
  });

  it('the underlying subdivided surface is a closed grid (only the intended openings are cut by the mesher)', () => {
    const b = built('coupe');
    // sections around the car are closed rings
    for (const y of [-1.5, -0.5, 0.5, 1.5]) {
      const ring = b.surface.section(y, 64) as Vec3[];
      expect(ring).toHaveLength(64);
      for (let k = 0; k < 64; k++) {
        const a = ring[k],
          c = ring[(k + 1) % 64];
        expect(Math.hypot(a[0] - c[0], a[2] - c[2])).toBeLessThan(0.4);
      }
    }
  });

  it('is left/right symmetric', () => {
    for (const t of ['coupe', 'van', 'prototype']) {
      const b = built(t);
      for (let iu = 0; iu <= 20; iu++)
        for (let iv = 1; iv < 10; iv++) {
          const u = iu / 20,
            v = iv / 20;
          const a = b.surface.pointAt(u, v).position,
            c = b.surface.pointAt(u, 1 - v).position;
          expect(Math.abs(a[0] + c[0]) + Math.abs(a[1] - c[1]) + Math.abs(a[2] - c[2])).toBeLessThan(1e-6);
        }
      const pairs = [
        ['door_FL', 'door_FR'],
        ['fender_FL', 'fender_FR']
      ];
      for (const [l, r] of pairs) {
        const pl = b.panels.find((p) => p.id === l),
          pr = b.panels.find((p) => p.id === r);
        if (!pl || !pr) continue;
        expect(pl.bounds.max[0]).toBeCloseTo(-pr.bounds.min[0], 4);
        expect(pl.bounds.min[1]).toBeCloseTo(pr.bounds.min[1], 4);
        expect(pl.bounds.max[2]).toBeCloseTo(pr.bounds.max[2], 4);
      }
      const shell = b.meshes.find((m) => m.name === 'body_shell') as MeshData;
      let sx = 0;
      for (let i = 0; i < shell.positions.length; i += 3) sx += shell.positions[i];
      expect(Math.abs(sx / (shell.positions.length / 3))).toBeLessThan(1e-3);
    }
  });
});

describe('body: panels', () => {
  it('splits the default coupe into the expected panels with sensible areas and hinges', () => {
    const b = built('coupe');
    const area = (part: string) => b.meshes.filter((m) => m.part === part && m.material !== 'glass').reduce((s, m) => s + triArea(m), 0);
    const ids = b.panels.map((p) => p.id).sort();
    expect(ids).toEqual(['bumper_F', 'bumper_R', 'door_FL', 'door_FR', 'fender_FL', 'fender_FR', 'hood', 'trunk'].sort());
    expect(area('hood')).toBeGreaterThan(1.0);
    expect(area('door_FL')).toBeGreaterThan(0.7);
    expect(area('fender_FL')).toBeGreaterThan(0.25);
    expect(area('bumper_F')).toBeGreaterThan(0.4);
    expect(area('bumper_R')).toBeGreaterThan(0.3);
    expect(area('trunk')).toBeGreaterThan(0.15);
    const L = b.surface.layout;
    const p = (id: string) => b.panels.find((q) => q.id === id) as NonNullable<(typeof b.panels)[number]>;
    expect(p('hood').bounds.max[1]).toBeLessThan(0);
    expect(p('bumper_F').bounds.min[1]).toBeLessThan(L.frontAxleY);
    expect(p('bumper_R').bounds.max[1]).toBeGreaterThan(L.rearAxleY);
    expect(p('door_FL').side).toBe('L');
    expect(p('door_FL').bounds.min[0]).toBeGreaterThan(0);
    expect(p('door_FR').bounds.max[0]).toBeLessThan(0);
    // door hinge at its front edge, roughly vertical
    const ha = p('door_FL').hingeAxis as [Vec3, Vec3];
    expect(ha).toBeTruthy();
    expect(Math.abs(ha[0][1] - p('door_FL').bounds.min[1])).toBeLessThan(0.15);
    expect(Math.abs(ha[1][2] - ha[0][2])).toBeGreaterThan(0.2);
    // hood hinges at the rear edge near the windscreen, axis across the car
    const hh = p('hood').hingeAxis as [Vec3, Vec3];
    expect(Math.abs(hh[0][1] - p('hood').bounds.max[1])).toBeLessThan(0.15);
    expect(Math.abs(hh[0][0] - hh[1][0])).toBeGreaterThan(0.5);
    // door glass goes with the door, windscreen is fixed glass
    expect(b.meshes.find((m) => m.name === 'glass_side_FL')?.part).toBe('door_FL');
    expect(b.meshes.find((m) => m.name === 'glass_windscreen')?.part).toBe('glass');
  });

  it('follows door count, tail type and door style', () => {
    const four = buildBody(design('sedan'));
    expect(four.panels.filter((p) => p.kind === 'door')).toHaveLength(4);
    const none = buildBody(design('coupe', { 'layout.doors': 'none' }));
    expect(none.panels.filter((p) => p.kind === 'door')).toHaveLength(0);
    const hatch = built('hatchback');
    expect(hatch.meshes.find((m) => m.name === 'glass_rear')?.part).toBe('trunk');
    const pickup = built('pickup');
    expect(pickup.panels.find((p) => p.id === 'trunk')?.hinge).toBe('bottom');
    const gull = buildBody(design('coupe', { 'layout.doorStyle': 'gullwing' }));
    const g = gull.panels.find((p) => p.id === 'door_FL');
    expect(g?.hinge).toBe('gullwing');
    expect(Math.abs((g?.hingeAxis as [Vec3, Vec3])[0][0])).toBeLessThan(0.05);
  });

  it('uses design.body.cuts instead of the defaults when given', () => {
    const d = design('coupe');
    const cuts = defaultCuts(d).filter((c) => c.id === 'hood');
    const b = buildBody({ ...d, body: { ...d.body, cuts } });
    expect(b.panels.map((p) => p.id)).toEqual(['hood']);
    expect(b.meshes.some((m) => m.part.startsWith('door_'))).toBe(false);
  });
});

describe('body: surface queries and layout', () => {
  it('pointAt -> project returns the same point; raycast hits it', () => {
    const b = built('coupe');
    const s = b.surface;
    let maxErr = 0;
    for (let iu = 1; iu < 15; iu++)
      for (let iv = 0; iv < 16; iv++) {
        const u = iu / 15,
          v = (iv + 0.5) / 16;
        const p = s.pointAt(u, v);
        expect(p.u).toBeCloseTo(u, 9);
        const q = s.project([p.position[0] + p.normal[0] * 0.003, p.position[1] + p.normal[1] * 0.003, p.position[2] + p.normal[2] * 0.003]);
        maxErr = Math.max(maxErr, Math.hypot(q.position[0] - p.position[0], q.position[1] - p.position[1], q.position[2] - p.position[2]));
        if (p.normal[2] > -0.2) {
          const o: Vec3 = [p.position[0] + p.normal[0] * 0.5, p.position[1] + p.normal[1] * 0.5, p.position[2] + p.normal[2] * 0.5];
          const r = s.raycast(o, [-p.normal[0], -p.normal[1], -p.normal[2]]);
          expect(r).not.toBeNull();
          const d = Math.hypot((r as { position: Vec3 }).position[0] - p.position[0], (r as { position: Vec3 }).position[1] - p.position[1], (r as { position: Vec3 }).position[2] - p.position[2]);
          expect(d).toBeLessThan(0.02);
        }
      }
    expect(maxErr).toBeLessThan(0.01);
    // project round-trips u,v where the surface is not folded
    const p = s.pointAt(0.5, 0.3);
    const q = s.project(p.position);
    expect(Math.abs(q.u - 0.5)).toBeLessThan(0.01);
    expect(Math.abs(q.v - 0.3)).toBeLessThan(0.01);
    expect(s.raycast([0, -10, 0.5], [0, 0, 1])).toBeNull();
  });

  it('follows the uv conventions and section()', () => {
    const b = built('sedan');
    const s = b.surface;
    expect(s.pointAt(0, 0.5).position[1]).toBeLessThan(s.pointAt(1, 0.5).position[1]);
    expect(s.pointAt(0.5, 0.25).position[0]).toBeGreaterThan(0.5); // left = +x
    expect(s.pointAt(0.5, 0.75).position[0]).toBeLessThan(-0.5);
    expect(s.pointAt(0.5, 0.5).position[2]).toBeGreaterThan(s.pointAt(0.5, 0).position[2] + 0.8);
    expect(s.section(s.bounds.max[1] + 0.5, 16)).toBeNull();
    const ring = s.section(0, 32) as Vec3[];
    expect(ring).toHaveLength(32);
    expect(ring[8][0]).toBeGreaterThan(0.5); // v = 0.25
    expect(ring[16][2]).toBeGreaterThan(1.0); // v = 0.5 roof
    expect(ring[8][0]).toBeCloseTo(-ring[24][0], 6);
  });

  it('fills the car layout', () => {
    for (const t of BODY_TYPES) {
      const L = built(t.id).surface.layout;
      expect(L.wheelbase).toBeGreaterThan(1.5);
      expect(L.frontAxleY).toBeLessThan(0);
      expect(L.rearAxleY).toBeGreaterThan(0);
      expect(L.floorZ).toBeGreaterThan(0);
      const central = design(t.id).body.values['layout.driverSide'] === 'centre';
      expect(L.seats.length).toBeGreaterThanOrEqual(central ? 1 : 2);
      if (central) expect(L.seats[0][0]).toBe(0);
      else expect(L.seats[0][0]).toBeGreaterThan(0); // LHD driver on +x
      expect(L.driverEye[2]).toBeGreaterThan(L.seats[0][2]);
      if (design(t.id).body.values['layout.roof'] !== 'open') expect(L.driverEye[2]).toBeLessThan(L.height);
      expect(L.steeringWheel[1]).toBeLessThan(L.seats[0][1]);
      for (const box of [L.engineBay, L.cabin, L.trunk]) for (let k = 0; k < 3; k++) expect(box.min[k]).toBeLessThan(box.max[k]);
    }
    const front = built('coupe').surface.layout;
    expect(front.engineBay.max[1]).toBeLessThanOrEqual(front.cabin.min[1] + 1e-9);
    const mid = built('supercar').surface.layout;
    expect(mid.enginePlacement).toBe('mid');
    expect(mid.engineBay.min[1]).toBeGreaterThanOrEqual(mid.cabin.max[1] - 1e-9);
    const rhd = buildBody(design('coupe', { 'layout.driverSide': 'rhd' })).surface.layout;
    expect(rhd.seats[0][0]).toBeLessThan(0);
    const rear = buildBody(design('coupe', { 'layout.enginePlacement': 'rear' })).surface.layout;
    expect(rear.engineBay.min[1]).toBeGreaterThan(0);
  });
});

describe('body: sculpt', () => {
  const roofStroke = (b: BodyResult, kind: 'inflate' | 'grab' = 'inflate') => {
    const p = b.surface.pointAt(0.5, 0.5);
    return { kind, point: p.position, normal: p.normal, delta: [0, 0, 0.05] as Vec3, radius: 0.35, strength: 1, symmetric: true, invert: false };
  };

  it('inflate raises the roof and the layer survives a wheelbase change', () => {
    const d = design('coupe');
    const b = built('coupe');
    const layer = applyBrush(d, b, roofStroke(b));
    expect(layer.topology).toBe(SCULPT_TOPOLOGY);
    expect(Object.keys(layer.offsets).length).toBeGreaterThan(10);
    const sculpted = { ...d, body: { ...d.body, sculpt: layer } };
    const after = buildBody(sculpted);
    const lift = after.surface.pointAt(0.5, 0.5).position[2] - b.surface.pointAt(0.5, 0.5).position[2];
    expect(lift).toBeGreaterThan(0.01);
    // change the wheelbase: the sculpt is kept and still raises the roof by about the same amount
    const longer = { ...sculpted, body: { ...sculpted.body, values: { ...sculpted.body.values, 'size.wheelbase': 2.9 } } };
    const plain = { ...longer, body: { ...longer.body, sculpt: { topology: '', offsets: {} } } };
    const a = buildBody(longer),
      c = buildBody(plain);
    expect(a.warnings.some((w) => /topology/.test(w))).toBe(false);
    const lift2 = a.surface.pointAt(0.5, 0.5).position[2] - c.surface.pointAt(0.5, 0.5).position[2];
    expect(lift2).toBeGreaterThan(lift * 0.6);
    expect(lift2).toBeLessThan(lift * 1.6);
  });

  it('every brush is finite, symmetric and fast', () => {
    const d = design('coupe');
    const b = built('coupe');
    for (const kind of ['grab', 'smooth', 'inflate', 'flatten', 'crease', 'pinch'] as const) {
      for (const invert of [false, true]) {
        const t0 = performance.now();
        const layer = applyBrush(d, b, { ...roofStroke(b, kind === 'grab' ? 'grab' : 'inflate'), kind, invert, point: b.surface.pointAt(0.3, 0.28).position, normal: b.surface.pointAt(0.3, 0.28).normal });
        const ms = performance.now() - t0;
        expect(ms).toBeLessThan(60);
        for (const o of Object.values(layer.offsets)) for (const x of o) expect(Number.isFinite(x)).toBe(true);
        if (kind !== 'smooth' && kind !== 'flatten') expect(Object.keys(layer.offsets).length).toBeGreaterThan(0);
        const s = buildBody({ ...d, body: { ...d.body, sculpt: layer } }).surface;
        for (const [u, v] of [[0.3, 0.28], [0.32, 0.3]]) {
          const l = s.pointAt(u, v).position,
            r = s.pointAt(u, 1 - v).position;
          expect(Math.abs(l[0] + r[0]) + Math.abs(l[2] - r[2])).toBeLessThan(1e-4);
        }
      }
    }
  });

  it('drops a sculpt layer from another topology with a warning', () => {
    const d = design('coupe');
    const b = buildBody({ ...d, body: { ...d.body, sculpt: { topology: 'something-else', offsets: { '5': [0.1, 0, 0] } } } });
    expect(b.warnings.some((w) => /topology/.test(w))).toBe(true);
  });

  it('moveCagePoints moves the surface near the handle', () => {
    const d = design('coupe');
    const b = built('coupe');
    // the roof centre handle of a mid station
    const idx = 20 * 26 + 13;
    const before: Vec3 = [b.cage.positions[idx * 3], b.cage.positions[idx * 3 + 1], b.cage.positions[idx * 3 + 2]];
    const layer = moveCagePoints(d, b, [idx], [0, 0, 0.1], true);
    const after = buildBody({ ...d, body: { ...d.body, sculpt: layer } });
    const near = after.surface.project([before[0], before[1], before[2] + 0.1]);
    // subdivision attenuates a single handle move: the surface follows by roughly half or more
    expect(near.position[2] - before[2]).toBeGreaterThan(0.03);
    const moved: Vec3 = [after.cage.positions[idx * 3], after.cage.positions[idx * 3 + 1], after.cage.positions[idx * 3 + 2]];
    expect(moved[2] - before[2]).toBeGreaterThan(0.05);
  });
});

describe('body: performance', () => {
  it('builds the default design within the interactive budget', () => {
    const d = createDefaultDesign();
    for (let i = 0; i < 3; i++) buildBody(d);
    const times: number[] = [];
    for (let i = 0; i < 7; i++) {
      const t0 = performance.now();
      buildBody(d);
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const median = times[3];
    console.log(`buildBody median ${median.toFixed(1)} ms`);
    // budget is 60 ms on a desktop; leave headroom for slow CI machines
    expect(median).toBeLessThan(150);
    const ex = buildBody(d, { quality: 'export' });
    const tris = (r: BodyResult) => r.meshes.reduce((s, m) => s + m.indices.length / 3, 0);
    expect(tris(ex)).toBeGreaterThan(tris(built('coupe')) * 3);
  });
});

describe('body: robustness', () => {
  it('builds valid meshes for random slider values across the hard limits', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 40; k++) {
      const d = createDefaultDesign(BODY_TYPES[k % BODY_TYPES.length].id);
      const v = { ...d.body.values };
      const extreme = k % 2 === 0;
      for (const p of bodyParamDefs) {
        if (rnd() > (extreme ? 0.6 : 0.3)) continue;
        if (p.kind === 'number') v[p.id] = extreme ? (rnd() < 0.5 ? p.min + (p.max - p.min) * 0.05 * rnd() : p.max - (p.max - p.min) * 0.05 * rnd()) : p.min + (p.max - p.min) * rnd();
        else if (p.kind === 'choice') v[p.id] = p.options[Math.floor(rnd() * p.options.length)].value;
        else if (p.kind === 'boolean') v[p.id] = rnd() < 0.5;
      }
      const b = buildBody({ ...d, body: { ...d.body, values: v } });
      for (const m of b.meshes) assertValidMesh(m);
      expect(b.meshes.some((m) => m.name === 'body_shell')).toBe(true);
      const s = b.surface;
      for (const x of s.project([0, 0, 1]).position) expect(Number.isFinite(x)).toBe(true);
    }
  });
});

describe('body: user cuts', () => {
  it("mirrors 'LR' cuts to both sides", () => {
    const d = design('coupe');
    const door = defaultCuts(d).find((c) => c.id === 'door_FL')!;
    const b = buildBody({ ...d, body: { ...d.body, cuts: [{ ...door, id: 'door_F', side: 'LR' }] } });
    expect(b.panels.map((p) => p.id).sort()).toEqual(['door_FL', 'door_FR']);
    expect(b.panels.find((p) => p.id === 'door_FR')?.side).toBe('R');
  });
});

describe('body: movable pillars', () => {
  it('provides A/B/C handles on every type and D handles on long-roof bodies', () => {
    for (const t of BODY_TYPES) {
      const hs = pillarHandles(design(t.id), built(t.id));
      expect(hs).toHaveLength(['wagon', 'van', 'suv'].includes(t.id) ? 16 : 12);
      expect(new Set(hs.map((h) => h.id)).size).toBe(hs.length);
      for (const h of hs) for (const x of h.position) expect(Number.isFinite(x)).toBe(true);
    }
  });

  it('converts symmetric and one-sided 3D drags to clamped values in under 5 ms', () => {
    const d = design('coupe');
    const b = built('coupe');
    const t0 = performance.now();
    let v = d.body.values;
    for (let i = 0; i < 200; i++) v = movePillar({ ...d, body: { ...d.body, values: v } }, b, 'A_L_top', [0.001, 0.002, 0.001], true);
    expect((performance.now() - t0) / 200).toBeLessThan(5);
    expect(v['pillars.a.top']).toBeCloseTo(0.4);
    expect(v['pillars.a.thickness']).toBeCloseTo(0.2);
    expect(v['size.height']).toBeCloseTo((d.body.values['size.height'] as number) + 0.2);
    const one = movePillar(d, b, 'B_R_base', [-0.03, 0.12, 0], false);
    expect(one['pillars.b.baseR']).toBeCloseTo(0.12);
    expect(one['pillars.b.baseL']).toBe(0);
    expect(one['pillars.b.thicknessR']).toBeCloseTo(0.03);
  });

  it('moves pillar handles and the associated glass/panel edges', () => {
    const d = design('sedan');
    const before = buildBody(d);
    const oldHandle = pillarHandles(d, before).find((h) => h.id === 'B_L_top')!;
    const oldGlass = before.meshes.find((m) => m.name === 'glass_side_FL')!;
    const values = movePillar(d, before, 'B_L_top', [0, 0.18, 0], true);
    const changed = { ...d, body: { ...d.body, values } };
    const after = buildBody(changed);
    const newHandle = pillarHandles(changed, after).find((h) => h.id === 'B_L_top')!;
    const newGlass = after.meshes.find((m) => m.name === 'glass_side_FL')!;
    expect(newHandle.position[1]).toBeGreaterThan(oldHandle.position[1] + 0.08);
    let glassShift = 0;
    for (let i = 1; i < Math.min(oldGlass.positions.length, newGlass.positions.length); i += 3) glassShift = Math.max(glassShift, Math.abs(newGlass.positions[i] - oldGlass.positions[i]));
    expect(glassShift).toBeGreaterThan(0.04);
    const pillarless = buildBody(design('coupe', { 'pillars.bPillarless': true }));
    expect(pillarHandles(design('coupe', { 'pillars.bPillarless': true }), pillarless).some((h) => h.pillar === 'B')).toBe(false);
  });
});

describe('body: removed panels and user holes', () => {
  const circular: BodyHole = { id: 'service_port', shape: 'circle', center: { u: 0.52, v: 0.23 }, size: [0.18, 0.13], rotation: 17, corner: 0, mirror: true, rim: 0.025 };

  it('removes panel meshes, adds return flanges/inner structure, and cuts a hole on all body types', () => {
    for (const t of BODY_TYPES) {
      const d = design(t.id);
      const b = buildBody({ ...d, body: { ...d.body, removedPanels: ['hood'], holes: [circular] } });
      expect(b.meshes.some((m) => m.part === 'hood')).toBe(false);
      expect(b.panels.some((p) => p.id === 'hood')).toBe(false);
      expect(b.meshes.some((m) => m.name === 'removed_hood_inner')).toBe(false);
      expect(b.meshes.some((m) => m.name === 'removed_hood_flange')).toBe(true);
      expect(b.meshes.some((m) => m.name === 'hole_service_port_inner')).toBe(true);
      expect(b.meshes.some((m) => m.name === 'hole_service_port_rim' && m.material === 'metal_bare')).toBe(true);
      for (const m of b.meshes) assertValidMesh(m);
      const outline = holeOutline(d, b, circular);
      expect(outline.length).toBeGreaterThanOrEqual(24);
      for (const p of outline) for (const x of p) expect(Number.isFinite(x)).toBe(true);
    }
  });

  it('a removed panel leaves an open aperture: nothing within 10 cm below the old skin at the panel centre', () => {
    for (const type of ['coupe', 'pickup', 'hatchback', 'convertible']) {
      const d = design(type);
      const cuts = expandCuts(defaultCuts(d));
      expect(cuts.length).toBeGreaterThan(4);
      for (const cut of cuts) {
        const b = buildBody({ ...d, body: { ...d.body, removedPanels: [cut.id] } });
        // sample point of the loop's interior nearest its centroid (centroids of wrapped loops can fall outside)
        const inside = (x: number, y: number) => {
          let c = false;
          for (let i = 0, j = cut.loop.length - 1; i < cut.loop.length; j = i++) {
            const [xi, yi] = cut.loop[i],
              [xj, yj] = cut.loop[j];
            if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
          }
          return c;
        };
        const cu = cut.loop.reduce((a, q) => a + q[0] / cut.loop.length, 0),
          cv = cut.loop.reduce((a, q) => a + q[1] / cut.loop.length, 0);
        let u = cu,
          v = cv,
          bestD = inside(cu, cv) ? 0 : Infinity;
        for (let i = 0; i <= 40 && bestD > 0; i++)
          for (let j = 0; j <= 40; j++) {
            const x = Math.min(...cut.loop.map((q) => q[0])) + ((Math.max(...cut.loop.map((q) => q[0])) - Math.min(...cut.loop.map((q) => q[0]))) * i) / 40;
            const y = Math.min(...cut.loop.map((q) => q[1])) + ((Math.max(...cut.loop.map((q) => q[1])) - Math.min(...cut.loop.map((q) => q[1]))) * j) / 40;
            const dd = Math.hypot(x - cu, y - cv);
            if (dd < bestD && inside(x, y)) [bestD, u, v] = [dd, x, y];
          }
        expect(bestD, `${type} ${cut.id} interior point`).toBeLessThan(Infinity);
        const sp = b.surface.pointAt(u, v);
        const n = sp.normal;
        // start just above the old skin and cast straight inward through the former panel area
        const o: Vec3 = [sp.position[0] + n[0] * 0.03, sp.position[1] + n[1] * 0.03, sp.position[2] + n[2] * 0.03];
        const hit = rayHit(b.meshes, o, [-n[0], -n[1], -n[2]], 0.13);
        expect(hit, `${type} ${cut.id}`).toBe(Infinity);
      }
    }
  });

  it('supports circle, rounded rect, slot and polygon holes that follow slider changes', () => {
    const holes: BodyHole[] = [
      circular,
      { ...circular, id: 'rect', shape: 'rect', center: { u: 0.62, v: 0.28 }, size: [0.22, 0.12], corner: 0.7, mirror: false },
      { ...circular, id: 'slot', shape: 'slot', center: { u: 0.7, v: 0.25 }, size: [0.3, 0.08], rotation: -12, mirror: false },
      { ...circular, id: 'poly', shape: 'polygon', center: { u: 0.4, v: 0.24 }, loop: [[0.37, 0.22], [0.44, 0.23], [0.42, 0.28]], mirror: false }
    ];
    const d = design('coupe');
    const a = buildBody({ ...d, body: { ...d.body, holes } });
    for (const h of holes) expect(a.meshes.some((m) => m.name === `hole_${h.id}_inner`)).toBe(true);
    const p0 = holeOutline(d, a, holes[1])[0];
    const d2 = design('coupe', { 'size.wheelbase': 3.1, 'size.width': 2.1 });
    const b = buildBody({ ...d2, body: { ...d2.body, holes } });
    const p1 = holeOutline(d2, b, holes[1])[0];
    expect(Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2])).toBeGreaterThan(0.02);
  });
});

describe('body: engine bays', () => {
  it('reports real bays and a firewall for all 11 types, three placements and both orientations', () => {
    for (const t of BODY_TYPES)
      for (const placement of ['front', 'mid', 'rear'] as const)
        for (const orientation of ['longitudinal', 'transverse'] as const) {
          const d = design(t.id, { 'layout.enginePlacement': placement });
          d.drivetrain = { ...d.drivetrain, 'engine.orientation': orientation };
          const L = buildBody(d).surface.layout;
          expect(L.enginePlacement).toBe(placement);
          expect(L.firewallY).toBeTypeOf('number');
          for (let k = 0; k < 3; k++) expect(L.engineBay.min[k]).toBeLessThan(L.engineBay.max[k]);
          if (placement === 'front') expect(L.firewallY).toBeCloseTo(L.engineBay.max[1]);
          else expect(L.firewallY).toBeCloseTo(L.engineBay.min[1]);
          expect(L.engineBay.min[0]).toBeGreaterThanOrEqual(-Math.min(L.trackFront, L.trackRear) / 2);
          expect(L.engineBay.max[0]).toBeLessThanOrEqual(Math.min(L.trackFront, L.trackRear) / 2);
        }
  });

  it('hood length, heights, overhang and bulge enlarge the front bay and match the skin', () => {
    const base = buildBody(design('coupe')).surface.layout;
    const big = buildBody(design('coupe', {
      'engineBay.hoodLength': 0.3,
      'engineBay.hoodHeightCowl': 0.12,
      'engineBay.hoodHeightFront': 0.1,
      'engineBay.noseLength': 0.25,
      'engineBay.frontOverhang': 0.2,
      'engineBay.bulge': 0.08
    })).surface.layout;
    expect(big.engineBay.max[1] - big.engineBay.min[1]).toBeGreaterThan(base.engineBay.max[1] - base.engineBay.min[1] + 0.3);
    expect(big.engineBay.max[2]).toBeGreaterThan(base.engineBay.max[2] + 0.08);
  });
});

describe('body: seats fit the greenhouse', () => {
  for (const t of BODY_TYPES) {
    it(`${t.id}: every seat hip point plus a 0.9 m head envelope is inside the body`, () => {
      const b = built(t.id);
      const L = b.surface.layout;
      const open = b.surface.layout && design(t.id).body.values['layout.roof'] === 'open';
      expect(L.seats.length).toBeGreaterThanOrEqual(design(t.id).body.values['layout.driverSide'] === 'centre' ? 1 : 2);
      for (const [x, y, z] of L.seats) {
        for (const yy of [y - 0.05, y + 0.12]) {
          const upHit = b.surface.raycast([x, yy, z], [0, 0, 1]);
          if (!open) {
            expect(upHit, `${t.id} seat ${[x, y, z]} has a roof above`).not.toBeNull();
            expect((upHit as { position: Vec3 }).position[2] - z, `${t.id} headroom at ${[x, y, z]}`).toBeGreaterThanOrEqual(0.9 - 1e-6);
          } else if (upHit) {
            expect(upHit.position[2] - z).toBeGreaterThan(0.3);
          }
          expect(b.surface.raycast([x, yy, z], [0, 0, -1]), 'floor below').not.toBeNull();
          // Open-wheel cockpits can have low sides; the seat must still sit inside the tub at hip height.
          const lowTub = open && design(t.id).body.values['layout.wheels'] !== 'enclosed';
          for (const h of lowTub ? [0.1] : open ? [0.45] : [0.45, 0.8, 0.9 - 0.02]) {
            for (const sx of [1, -1]) expect(b.surface.raycast([x, yy, z + h], [sx, 0, 0]), `${t.id} side at +${h}`).not.toBeNull();
          }
        }
        const c = L.cabin;
        expect(x).toBeGreaterThan(c.min[0]);
        expect(x).toBeLessThan(c.max[0]);
        expect(y).toBeGreaterThanOrEqual(c.min[1]);
        expect(y).toBeLessThanOrEqual(c.max[1]);
      }
    });
  }
  it('respects layout.seatRows within what fits', () => {
    const one = buildBody(design('sedan', { 'layout.seatRows': 1 })).surface.layout.seats;
    expect(one).toHaveLength(2);
    const two = buildBody(design('sedan', { 'layout.seatRows': 2 })).surface.layout.seats;
    expect(two).toHaveLength(4);
    const van = buildBody(design('van', { 'layout.seatRows': 3 })).surface.layout.seats;
    expect(van).toHaveLength(6);
  });
});
