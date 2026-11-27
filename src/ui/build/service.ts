import type { FixtureFace } from '../../parts/face-placement';
import type { DetailedDyno } from '../../engine/cycle';
/** Talks to the build worker; falls back to running the same host on the main thread if workers are unavailable. */
import type { BodyHole, CarDesign, FixtureInstance, Values } from '../../core/design';
import type { BrushStroke } from '../../body';
import type { Vec3 } from '../../core/mesh';
import { stripReferences } from '../reference/reference';
import { BuildHost } from './host';
import type { BuildBackend, BuiltLite, Request, Response } from './types';

type DistOmit<T, K extends string> = T extends unknown ? Omit<T, K> : never;
type Pending = { resolve: (v: { result: unknown; ms: number }) => void; reject: (e: Error) => void };

/** Reference images are editor-only: keep them out of every build request. */
function withoutReferences<T extends object>(req: T): T {
  const d = (req as { design?: { references?: unknown } }).design;
  return d && d.references !== undefined ? { ...req, design: stripReferences(d) } : req;
}

class MainBackend implements BuildBackend {
  readonly mode = 'main' as const;
  private host = new BuildHost();
  private async call(req: Request) {
    await new Promise((r) => setTimeout(r, 0)); // let the UI paint first
    const r = this.host.handle(withoutReferences(req), false);
    return { result: await r.result, ms: r.ms };
  }
  private id = 0;
  async detailedDyno(values: Values) {
    return (await this.call({ id: ++this.id, type: 'detailed-dyno', values })).result as DetailedDyno;
  }
  async build(design: CarDesign, rev: number) {
    const r = await this.call({ id: ++this.id, type: 'build', design, rev });
    return { car: r.result as BuiltLite, ms: r.ms };
  }
  async brush(design: CarDesign, rev: number, stroke: BrushStroke, begin: boolean, useBase: boolean) {
    return (await this.call({ id: ++this.id, type: 'brush', design, rev, stroke, begin, useBase })).result as never;
  }
  async cage(design: CarDesign, rev: number, indices: number[], delta: Vec3, symmetric: boolean, radius: number, begin: boolean) {
    return (await this.call({ id: ++this.id, type: 'cage', design, rev, indices, delta, symmetric, radius, begin })).result as never;
  }
  async pillarHandles(design: CarDesign, rev: number) {
    return (await this.call({ id: ++this.id, type: 'pillar-handles', design, rev })).result as never;
  }
  async pillar(design: CarDesign, rev: number, handleId: string, delta: Vec3, symmetric: boolean, begin: boolean) {
    return (await this.call({ id: ++this.id, type: 'pillar', design, rev, handleId, delta, symmetric, begin })).result as never;
  }
  async holeOutline(design: CarDesign, rev: number, hole: BodyHole) {
    return (await this.call({ id: ++this.id, type: 'hole-outline', design, rev, hole })).result as never;
  }
  async install(variantId: string, existing: FixtureInstance[], anchor?: { u: number; v: number }) {
    return (await this.call({ id: ++this.id, type: 'install', variantId, existing, anchor })).result as never;
  }
  async fixturePreview(fixtures: FixtureInstance[]) {
    return (await this.call({ id: ++this.id, type: 'fixture-preview', fixtures })).result as never;
  }
  async dropPreview(variantId: string, existing: FixtureInstance[], point: Vec3) {
    return (await this.call({ id: ++this.id, type: 'drop-preview', variantId, existing, point })).result as never;
  }
  async project(p: Vec3, face?: FixtureFace) {
    return (await this.call({ id: ++this.id, type: 'project', p, face })).result as never;
  }
  async packageMod(design: CarDesign, rev: number) {
    return (await this.call({ id: ++this.id, type: 'package', design, rev })).result as Uint8Array;
  }
  async settle(design: CarDesign, rev: number) {
    return (await this.call({ id: ++this.id, type: 'settle', design, rev })).result as never;
  }
  async preview(design: CarDesign, rev: number) {
    return (await this.call({ id: ++this.id, type: 'preview', design, rev })).result as Uint8Array | null;
  }
}

class WorkerBackend implements BuildBackend {
  readonly mode = 'worker' as const;
  private id = 0;
  private pending = new Map<number, Pending>();
  constructor(private worker: Worker) {
    worker.onmessage = (e: MessageEvent<Response>) => {
      const m = e.data;
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.ok) p.resolve({ result: m.result, ms: m.ms });
      else p.reject(new Error(m.error));
    };
  }
  fail(err: Error) {
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
  }
  private call(req: DistOmit<Request, 'id'>) {
    const id = ++this.id;
    return new Promise<{ result: unknown; ms: number }>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ ...withoutReferences(req), id });
    });
  }
  async detailedDyno(values: Values) {
    return (await this.call({ type: 'detailed-dyno', values })).result as DetailedDyno;
  }
  async build(design: CarDesign, rev: number) {
    const r = await this.call({ type: 'build', design, rev });
    return { car: r.result as BuiltLite, ms: r.ms };
  }
  async brush(design: CarDesign, rev: number, stroke: BrushStroke, begin: boolean, useBase: boolean) {
    return (await this.call({ type: 'brush', design, rev, stroke, begin, useBase })).result as never;
  }
  async cage(design: CarDesign, rev: number, indices: number[], delta: Vec3, symmetric: boolean, radius: number, begin: boolean) {
    return (await this.call({ type: 'cage', design, rev, indices, delta, symmetric, radius, begin })).result as never;
  }
  async pillarHandles(design: CarDesign, rev: number) {
    return (await this.call({ type: 'pillar-handles', design, rev })).result as never;
  }
  async pillar(design: CarDesign, rev: number, handleId: string, delta: Vec3, symmetric: boolean, begin: boolean) {
    return (await this.call({ type: 'pillar', design, rev, handleId, delta, symmetric, begin })).result as never;
  }
  async holeOutline(design: CarDesign, rev: number, hole: BodyHole) {
    return (await this.call({ type: 'hole-outline', design, rev, hole })).result as never;
  }
  async install(variantId: string, existing: FixtureInstance[], anchor?: { u: number; v: number }) {
    return (await this.call({ type: 'install', variantId, existing, anchor })).result as never;
  }
  async fixturePreview(fixtures: FixtureInstance[]) {
    return (await this.call({ type: 'fixture-preview', fixtures })).result as never;
  }
  async dropPreview(variantId: string, existing: FixtureInstance[], point: Vec3) {
    return (await this.call({ type: 'drop-preview', variantId, existing, point })).result as never;
  }
  async project(p: Vec3, face?: FixtureFace) {
    return (await this.call({ type: 'project', p, face })).result as never;
  }
  async packageMod(design: CarDesign, rev: number) {
    return (await this.call({ type: 'package', design, rev })).result as Uint8Array;
  }
  async settle(design: CarDesign, rev: number) {
    return (await this.call({ type: 'settle', design, rev })).result as never;
  }
  async preview(design: CarDesign, rev: number) {
    return (await this.call({ type: 'preview', design, rev })).result as Uint8Array | null;
  }
}

/** Delegating backend that switches to the main thread if the worker cannot start. */
export class BuildService implements BuildBackend {
  private backend: BuildBackend;
  constructor() {
    this.backend = this.start();
  }
  get mode() {
    return this.backend.mode;
  }
  private start(): BuildBackend {
    try {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      const wb = new WorkerBackend(worker);
      worker.onerror = (e) => {
        console.warn('Build worker failed, falling back to the main thread', e.message);
        this.backend = new MainBackend();
        wb.fail(new Error('worker-failed'));
      };
      return wb;
    } catch {
      return new MainBackend();
    }
  }
  private async retry<T>(fn: (b: BuildBackend) => Promise<T>): Promise<T> {
    try {
      return await fn(this.backend);
    } catch (e) {
      if (e instanceof Error && e.message === 'worker-failed') return fn(this.backend);
      throw e;
    }
  }
  detailedDyno(values: Values) {
    return this.retry((b) => b.detailedDyno(values));
  }
  build(d: CarDesign, rev: number) {
    return this.retry((b) => b.build(d, rev));
  }
  brush(d: CarDesign, rev: number, s: BrushStroke, begin: boolean, useBase: boolean) {
    return this.retry((b) => b.brush(d, rev, s, begin, useBase));
  }
  cage(d: CarDesign, rev: number, indices: number[], delta: Vec3, symmetric: boolean, radius: number, begin: boolean) {
    return this.retry((b) => b.cage(d, rev, indices, delta, symmetric, radius, begin));
  }
  pillarHandles(d: CarDesign, rev: number) {
    return this.retry((b) => b.pillarHandles(d, rev));
  }
  pillar(d: CarDesign, rev: number, handleId: string, delta: Vec3, symmetric: boolean, begin: boolean) {
    return this.retry((b) => b.pillar(d, rev, handleId, delta, symmetric, begin));
  }
  holeOutline(d: CarDesign, rev: number, hole: BodyHole) {
    return this.retry((b) => b.holeOutline(d, rev, hole));
  }
  install(variantId: string, existing: FixtureInstance[], anchor?: { u: number; v: number }) {
    return this.retry((b) => b.install(variantId, existing, anchor));
  }
  fixturePreview(fixtures: FixtureInstance[]) {
    return this.retry((b) => b.fixturePreview(fixtures));
  }
  dropPreview(variantId: string, existing: FixtureInstance[], point: Vec3) {
    return this.retry((b) => b.dropPreview(variantId, existing, point));
  }
  project(p: Vec3, face?: FixtureFace) {
    return this.retry((b) => b.project(p, face));
  }
  packageMod(d: CarDesign, rev: number) {
    return this.retry((b) => b.packageMod(d, rev));
  }
  settle(d: CarDesign, rev: number) {
    return this.retry((b) => b.settle(d, rev));
  }
  preview(d: CarDesign, rev: number) {
    return this.retry((b) => b.preview(d, rev));
  }
}
