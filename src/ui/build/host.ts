import { facePlacementAnchor } from '../../parts/face-placement';
import { simulateCycle } from '../../engine/cycle';
/** Runs inside the worker (or on the main thread as a fallback): builds cars and answers queries about the last build. */
import { resolveGrillePlacement } from '../../parts/grille';
import { fixtureFrame, refineUV, seatedPose } from '../../parts/fixtures';
import { installFixture, installFixtureAt } from '../../parts/catalog';
import { buildFixtures as buildFixtureMeshes } from '../../parts/fixtures';
import * as bodyMod from '../../body';
import type { BrushStroke } from '../../body';
import { settleTest } from '../../beamng';
import * as exportMod from '../../export';
import type { BuiltCar } from '../../core/contracts';
import type { BodyHole, CarDesign, FixtureInstance, SculptLayer, Values } from '../../core/design';
import type { MeshData, Vec3 } from '../../core/mesh';
import { computeNormals } from '../../core/mesh';
import { buildCar } from '../../core/pipeline';
import { optionalExport } from '../state/optional';
import type { BuiltLite, PillarHandle, Request } from './types';

/** Transfer list for placed meshes; buffers shared between meshes (mirrored copies, shared indices) must appear once. */
function meshTransfer(meshes: MeshData[]): ArrayBuffer[] {
  const t = new Set<ArrayBuffer>();
  for (const m of meshes) for (const a of [m.positions, m.indices, m.normals, m.uvs]) if (a) t.add(a.buffer as ArrayBuffer);
  return [...t];
}

export class BuildHost {
  /** Last live (preview-quality) build: the viewport, brushes and surface queries use it. */
  private last: { car: BuiltCar; rev: number } | null = null;
  /** Last export-quality build (ride height trimmed): packaging, settle test and preview image use it. */
  private exported: { car: BuiltCar; rev: number } | null = null;
  private base: { design: CarDesign; car: BuiltCar } | null = null;
  private pillarBase: { design: CarDesign; car: BuiltCar } | null = null;

  private ensure(design: CarDesign, rev: number): BuiltCar {
    if (!this.exported || this.exported.rev !== rev) this.exported = { car: buildCar(design, { quality: 'export' }), rev };
    return this.exported.car;
  }

  build(design: CarDesign, rev: number, clone: boolean): { car: BuiltLite; ms: number } {
    const t0 = performance.now();
    const car = buildCar(design, { quality: 'preview' });
    this.last = { car, rev };
    const cp = <T extends ArrayBufferView>(a: T): T => (clone ? ((a as unknown as { slice(): T }).slice()) : a);
    const meshes = car.meshes.map((m) => ({
      ...m,
      positions: cp(m.positions),
      normals: m.normals ? cp(m.normals) : computeNormals(m),
      uvs: m.uvs ? cp(m.uvs) : undefined,
      indices: cp(m.indices)
    }));
    const lite: BuiltLite = {
      design,
      fixtureFrames: Object.fromEntries(design.fixtures.map((saved) => { const f = resolveGrillePlacement(design, car.body.surface, saved); return [f.id, seatedPose(car.body.surface, Math.min(1, Math.max(0, f.anchor.u)), f.anchor.v, f).base]; })),
      meshes,
      body: {
        panels: car.body.panels,
        cage: { positions: cp(car.body.cage.positions), edges: cp(car.body.cage.edges) },
        warnings: car.body.warnings,
        bounds: car.body.surface.bounds,
        layout: car.body.surface.layout
      },
      engine: car.engine,
      engineVariants: car.engineVariants.map((v) => ({ id: v.id, spec: v.spec })),
      wheels: { front: car.wheels.front, rear: car.wheels.rear },
      vehicle: car.vehicle,
      warnings: car.warnings,
      triangles: car.meshes.reduce((s, m) => s + m.indices.length / 3, 0)
    };
    return { car: lite, ms: performance.now() - t0 };
  }

  /** Fixture-only build on the last body: no body, wheels, engine or interior work. */
  private previewMeshes(fixtures: FixtureInstance[]): MeshData[] {
    const car = this.last!.car;
    return buildFixtureMeshes({ ...car.design, fixtures }, car.body.surface, car.body.panels);
  }

  handle(req: Request, clone: boolean): { result: unknown; ms: number; transfer: ArrayBuffer[] } {
    const t0 = performance.now();
    switch (req.type) {
      case 'detailed-dyno':
        return { result: simulateCycle(req.values), ms: performance.now() - t0, transfer: [] };
      case 'build': {
        const r = this.build(req.design, req.rev, clone);
        const transfer: ArrayBuffer[] = [];
        if (clone) {
          for (const m of r.car.meshes) {
            transfer.push(m.positions.buffer as ArrayBuffer, (m.normals as Float32Array).buffer as ArrayBuffer, m.indices.buffer as ArrayBuffer);
            if (m.uvs) transfer.push(m.uvs.buffer as ArrayBuffer);
          }
          transfer.push(r.car.body.cage.positions.buffer as ArrayBuffer, r.car.body.cage.edges.buffer as ArrayBuffer);
        }
        return { result: r.car, ms: r.ms, transfer };
      }
      case 'brush': {
        if (!this.last) throw new Error('Nothing built yet');
        if (req.begin || !this.base) this.base = { design: req.design, car: this.last.car };
        const src = req.useBase ? this.base : { design: req.design, car: this.last.car };
        return { result: bodyMod.applyBrush(src.design, src.car.body, req.stroke), ms: performance.now() - t0, transfer: [] };
      }
      case 'cage': {
        if (!this.last) throw new Error('Nothing built yet');
        if (req.begin || !this.base) this.base = { design: req.design, car: this.last.car };
        return { result: this.moveCage(this.base, req), ms: performance.now() - t0, transfer: [] };
      }
      case 'pillar-handles': {
        if (!this.last) throw new Error('Nothing built yet');
        return { result: this.pillarHandles(req.design, this.last.car), ms: performance.now() - t0, transfer: [] };
      }
      case 'pillar': {
        if (!this.last) throw new Error('Nothing built yet');
        if (req.begin || !this.pillarBase) this.pillarBase = { design: req.design, car: this.last.car };
        return { result: this.movePillar(this.pillarBase, req.handleId, req.delta, req.symmetric), ms: performance.now() - t0, transfer: [] };
      }
      case 'hole-outline': {
        if (!this.last) throw new Error('Nothing built yet');
        return { result: this.holeOutline(req.design, this.last.car, req.hole), ms: performance.now() - t0, transfer: [] };
      }
      case 'install': {
        if (!this.last) throw new Error('Nothing built yet');
        const surface = this.last.car.body.surface;
        return { result: req.anchor ? installFixtureAt(req.variantId, surface, req.existing, req.anchor) : installFixture(req.variantId, surface, req.existing), ms: 0, transfer: [] };
      }
      case 'fixture-preview': {
        if (!this.last) throw new Error('Nothing built yet');
        const meshes = this.previewMeshes(req.fixtures);
        return { result: { meshes, ms: performance.now() - t0 }, ms: performance.now() - t0, transfer: clone ? meshTransfer(meshes) : [] };
      }
      case 'drop-preview': {
        if (!this.last) throw new Error('Nothing built yet');
        const surface = this.last.car.body.surface;
        const sp = surface.project(req.point);
        const anchor = refineUV(surface, sp);
        const instances = installFixtureAt(req.variantId, surface, req.existing, anchor);
        if (!instances.length) return { result: null, ms: 0, transfer: [] };
        const meshes = this.previewMeshes(instances);
        return { result: { anchor, instances, meshes, ms: performance.now() - t0 }, ms: performance.now() - t0, transfer: clone ? meshTransfer(meshes) : [] };
      }
      case 'project': {
        const s = this.last?.car.body.surface;
        const a = s && req.face ? facePlacementAnchor(s, { face: req.face, horizontal: req.face === 'front' || req.face === 'rear' ? req.p[0] : req.p[1] - s.layout.frontAxleY, height: req.p[2] }) : null;
        const p = req.face ? a && s ? s.pointAt(a.u, a.v) : null : s?.project(req.p);
        return { result: p && s ? { ...p, fixtureFrame: fixtureFrame(s, p.u, p.v) } : null, ms: 0, transfer: [] };
      }
      case 'package': {
        const bytes = exportMod.packageMod(this.ensure(req.design, req.rev));
        return { result: bytes, ms: 0, transfer: [] };
      }
      case 'settle':
        return { result: settleTest(this.ensure(req.design, req.rev).vehicle), ms: performance.now() - t0, transfer: [] };
      case 'preview': {
        const fn = optionalExport<(b: BuiltCar) => Record<string, string | Uint8Array>>(exportMod, 'modFiles');
        if (!fn) return { result: null, ms: 0, transfer: [] };
        const files = fn(this.ensure(req.design, req.rev));
        const key = Object.keys(files).find((k) => /default\.(png|jpg)$/i.test(k));
        const v = key ? files[key] : null;
        return { result: v instanceof Uint8Array && v.length ? v : null, ms: 0, transfer: [] };
      }
    }
  }

  /**
   * Moves cage points. Uses src/body `moveCagePoints(design, body, indices, delta, symmetric)` when the body module
   * provides it (returning a SculptLayer or a CarDesign); otherwise emulates it with one grab stroke per point.
   */
  private moveCage(base: { design: CarDesign; car: BuiltCar }, req: Extract<Request, { type: 'cage' }>): SculptLayer {
    const fn = optionalExport<(d: CarDesign, b: BuiltCar['body'], i: number[], delta: Vec3, sym: boolean) => unknown>(bodyMod, 'moveCagePoints');
    if (fn) {
      const r = fn(base.design, base.car.body, req.indices, req.delta, req.symmetric) as { offsets?: unknown; body?: { sculpt: SculptLayer } };
      if (r && r.offsets) return r as SculptLayer;
      if (r && r.body) return r.body.sculpt;
    }
    let design = base.design;
    const pos = base.car.body.cage.positions;
    for (const i of req.indices) {
      const point: Vec3 = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
      const sp = base.car.body.surface.project(point);
      const stroke: BrushStroke = { kind: 'grab', point: sp.position, normal: sp.normal, delta: req.delta, radius: req.radius, strength: 1, symmetric: req.symmetric, invert: false };
      design = { ...design, body: { ...design.body, sculpt: bodyMod.applyBrush(design, base.car.body, stroke) } };
    }
    return design.body.sculpt;
  }

  private pillarHandles(design: CarDesign, car: BuiltCar): PillarHandle[] {
    const fn = optionalExport<(d: CarDesign, b: BuiltCar['body']) => unknown>(bodyMod, 'pillarHandles');
    const raw = fn?.(design, car.body);
    const out: PillarHandle[] = [];
    const add = (id: string, value: unknown) => {
      const o = value as { id?: unknown; label?: unknown; position?: unknown; point?: unknown } | number[];
      const p = Array.isArray(o) ? o : (o.position ?? o.point);
      if (!Array.isArray(p) || p.length < 3 || !p.slice(0, 3).every(Number.isFinite)) return;
      const hid = String(Array.isArray(o) ? id : o.id ?? id);
      out.push({ id: hid, label: Array.isArray(o) ? hid : String(o.label ?? hid), position: [Number(p[0]), Number(p[1]), Number(p[2])] });
    };
    if (Array.isArray(raw)) raw.forEach((x, i) => add(String((x as { id?: unknown })?.id ?? i), x));
    else if (raw && typeof raw === 'object') Object.entries(raw as Record<string, unknown>).forEach(([id, v]) => add(id, v));
    if (out.length) return out;

    // Older body modules still get useful A/B/C(/D) handles, derived from their queryable surface.
    const l = car.body.surface.layout;
    const ys = [l.cabin.min[1], l.cabin.min[1] + (l.cabin.max[1] - l.cabin.min[1]) * 0.5, l.cabin.max[1]];
    const doors = String(design.body.values['layout.doors'] ?? '2');
    if (doors === '4' || l.cabin.max[1] - l.cabin.min[1] > 2.1) ys.splice(2, 0, l.cabin.min[1] + (l.cabin.max[1] - l.cabin.min[1]) * 0.76);
    return ys.map((y, i) => {
      const sp = car.body.surface.project([car.body.surface.bounds.max[0] + 0.5, y, l.cabin.max[2] * 0.72]);
      const id = `${String.fromCharCode(65 + i)}_pillar`;
      return { id, label: `${String.fromCharCode(65 + i)}-pillar`, position: sp.position };
    });
  }

  private movePillar(base: { design: CarDesign; car: BuiltCar }, handleId: string, delta: Vec3, symmetric: boolean): Values {
    const fn = optionalExport<(d: CarDesign, b: BuiltCar['body'], id: string, delta: Vec3, symmetric: boolean) => unknown>(bodyMod, 'movePillar');
    const r = fn?.(base.design, base.car.body, handleId, delta, symmetric) as Values | { body?: { values?: Values }; values?: Values } | undefined;
    const wrapped = r as { body?: { values?: Values }; values?: Values } | undefined;
    if (wrapped?.body?.values) return wrapped.body.values;
    if (wrapped?.values && typeof wrapped.values === 'object') return wrapped.values;
    if (r) return r as Values;

    const values = { ...base.design.body.values };
    const id = handleId.toLowerCase();
    const put = (key: string, v: number) => {
      if (typeof values[key] === 'number') values[key] = v;
    };
    if (id.startsWith('a')) put('cabin.aPillar', Number(values['cabin.aPillar']) + delta[1]);
    else if (id.startsWith('b')) put('cabin.bPillar', Math.max(0.15, Math.min(0.9, Number(values['cabin.bPillar']) + delta[1] / Math.max(0.4, Number(values['cabin.roofLength'])))));
    else {
      put('cabin.roofLength', Math.max(0.05, Number(values['cabin.roofLength']) + delta[1]));
      put('cabin.cPillarWidth', Math.max(0.02, Number(values['cabin.cPillarWidth']) + delta[0] * (symmetric ? 1 : 0.5)));
    }
    return values;
  }

  private holeOutline(design: CarDesign, car: BuiltCar, hole: BodyHole): Vec3[][] {
    const fn = optionalExport<(d: CarDesign, b: BuiltCar['body'], h: BodyHole) => Vec3[]>(bodyMod, 'holeOutline');
    const one = (h: BodyHole): Vec3[] => {
      const got = fn?.(design, car.body, h);
      if (Array.isArray(got) && got.length > 2) return got;
      const n = h.shape === 'rect' ? 4 : h.shape === 'slot' ? 20 : 32;
      const b = car.body.surface.bounds;
      const du = h.size[0] / Math.max(0.1, b.max[1] - b.min[1]);
      const dv = h.size[1] / Math.max(0.1, 2 * ((b.max[0] - b.min[0]) + (b.max[2] - b.min[2])));
      const a = (h.rotation * Math.PI) / 180;
      const pts: Vec3[] = [];
      for (let i = 0; i < n; i++) {
        const t = (i / n) * Math.PI * 2;
        let x = Math.cos(t), y = Math.sin(t);
        if (h.shape === 'rect') { x = i === 0 || i === 3 ? -1 : 1; y = i < 2 ? -1 : 1; }
        if (h.shape === 'slot') x += Math.sign(x || 1) * 0.8;
        const ru = x * du * 0.5, rv = y * dv * 0.5;
        pts.push(car.body.surface.pointAt(Math.max(0, Math.min(1, h.center.u + ru * Math.cos(a) - rv * Math.sin(a))), Math.max(0, Math.min(1, h.center.v + ru * Math.sin(a) + rv * Math.cos(a)))).position);
      }
      return pts;
    };
    const base = { ...hole, mirror: false };
    const paths = [one(base)];
    if (hole.mirror && Math.abs(hole.center.v - 0.5) > 0.001) paths.push(one({ ...base, center: { u: hole.center.u, v: 1 - hole.center.v }, ...(hole.recess?.faceLocal ? { rotation: -hole.rotation } : {}) }));
    return paths;
  }
}
