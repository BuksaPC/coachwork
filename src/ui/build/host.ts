/** Runs inside the worker (or on the main thread as a fallback): builds cars and answers queries about the last build. */
import { installFixture } from '../../parts/catalog';
import * as bodyMod from '../../body';
import type { BrushStroke } from '../../body';
import { settleTest } from '../../beamng';
import * as exportMod from '../../export';
import type { BuiltCar } from '../../core/contracts';
import type { CarDesign, SculptLayer } from '../../core/design';
import type { Vec3 } from '../../core/mesh';
import { computeNormals } from '../../core/mesh';
import { buildCar } from '../../core/pipeline';
import { optionalExport } from '../state/optional';
import type { BuiltLite, Request } from './types';

export class BuildHost {
  /** Last live (preview-quality) build: the viewport, brushes and surface queries use it. */
  private last: { car: BuiltCar; rev: number } | null = null;
  /** Last export-quality build (ride height trimmed): packaging, settle test and preview image use it. */
  private exported: { car: BuiltCar; rev: number } | null = null;
  private base: { design: CarDesign; car: BuiltCar } | null = null;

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

  handle(req: Request, clone: boolean): { result: unknown; ms: number; transfer: ArrayBuffer[] } {
    const t0 = performance.now();
    switch (req.type) {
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
      case 'install': {
        if (!this.last) throw new Error('Nothing built yet');
        return { result: installFixture(req.variantId, this.last.car.body.surface, req.existing), ms: 0, transfer: [] };
      }
      case 'project': {
        const s = this.last?.car.body.surface;
        return { result: s ? s.project(req.p) : null, ms: 0, transfer: [] };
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
}
