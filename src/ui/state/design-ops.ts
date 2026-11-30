/** Pure helpers that produce new designs. */
import * as bodyMod from '../../body';
import type { BodyHole, CarDesign, FixtureInstance, PanelCut, Values } from '../../core/design';
import { createDefaultDesign } from '../../core/pipeline';
import { setEngineValue } from '../../engine/config';
import { defaultsOf, type ParamValue } from '../../core/params';

export type ValuesTarget =
  | { kind: 'body' | 'wheels' | 'chassis' | 'drivetrain' | 'interior' | 'paint' }
  | { kind: 'engine'; id: string }
  | { kind: 'fixture'; id: string };

export function valuesOf(design: CarDesign, t: ValuesTarget): Values {
  switch (t.kind) {
    case 'body':
      return design.body.values;
    case 'engine':
      return design.engines.find((e) => e.id === t.id)?.values ?? {};
    case 'fixture':
      return design.fixtures.find((f) => f.id === t.id)?.values ?? {};
    default:
      return design[t.kind];
  }
}

export function withValue(design: CarDesign, t: ValuesTarget, id: string, value: ParamValue): CarDesign {
  switch (t.kind) {
    case 'body':
      return { ...design, body: { ...design.body, values: { ...design.body.values, [id]: value } } };
    case 'engine':
      return { ...design, engines: design.engines.map((e) => (e.id === t.id ? { ...e, values: setEngineValue(e.values, id, value) } : e)) };
    case 'fixture':
      return { ...design, fixtures: design.fixtures.map((f) => (f.id === t.id ? { ...f, values: { ...f.values, [id]: value } } : f)) };
    default:
      return { ...design, [t.kind]: { ...design[t.kind], [id]: value } };
  }
}

export function withFixture(design: CarDesign, id: string, patch: Partial<FixtureInstance>): CarDesign {
  return { ...design, fixtures: design.fixtures.map((f) => (f.id === id ? { ...f, ...patch } : f)) };
}

export function uniqueId(prefix: string, taken: string[]): string {
  let n = taken.length + 1;
  while (taken.includes(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

export function addFixture(
  design: CarDesign,
  type: { id: string; paramDefs: Parameters<typeof defaultsOf>[0]; defaultAnchor: { u: number; v: number }; mirrorable: boolean }
): { design: CarDesign; id: string } {
  const id = uniqueId('fx', design.fixtures.map((f) => f.id));
  const fx: FixtureInstance = {
    id,
    type: type.id,
    values: defaultsOf(type.paramDefs),
    anchor: { ...type.defaultAnchor },
    offset: 0,
    rotation: 0,
    scale: [1, 1, 1],
    mirror: type.mirrorable
  };
  return { design: { ...design, fixtures: [...design.fixtures, fx] }, id };
}

export function duplicateFixture(design: CarDesign, id: string): { design: CarDesign; id: string } {
  const src = design.fixtures.find((f) => f.id === id);
  if (!src) return { design, id };
  const nid = uniqueId('fx', design.fixtures.map((f) => f.id));
  const copy: FixtureInstance = { ...src, id: nid, values: { ...src.values }, anchor: { u: Math.min(1, src.anchor.u + 0.03), v: src.anchor.v }, scale: [...src.scale], ...(src.localOffset ? { localOffset: [...src.localOffset] } : {}), ...(src.rotation3 ? { rotation3: [...src.rotation3] } : {}) };
  return { design: { ...design, fixtures: [...design.fixtures, copy] }, id: nid };
}

export function removeFixture(design: CarDesign, id: string): CarDesign {
  return { ...design, fixtures: design.fixtures.filter((f) => f.id !== id) };
}

export function newCar(template: string): CarDesign {
  const base = createDefaultDesign(template);
  const label = bodyMod.BODY_TYPES.find((b) => b.id === template)?.label ?? template;
  return { ...base, meta: { ...base.meta, name: `Untitled ${label}`, bodyStyle: label } };
}

/** Cuts to edit: the design's own, else the template defaults. */
export function effectiveCuts(design: CarDesign): PanelCut[] {
  if (design.body.cuts.length) return design.body.cuts;
  try {
    return bodyMod.defaultCuts(design);
  } catch {
    return [];
  }
}

export function withCut(design: CarDesign, id: string, patch: Partial<PanelCut>): CarDesign {
  const cuts = effectiveCuts(design).map((c) => (c.id === id ? { ...c, ...patch } : c));
  return { ...design, body: { ...design.body, cuts } };
}

export function validVehicleId(id: string): boolean {
  return /^[a-z][a-z0-9_]{2,31}$/.test(id);
}

/** Removes every fixture whose category matches (used before installing into an exclusive category). */
export function removeFixturesWhere(design: CarDesign, pred: (f: FixtureInstance) => boolean): CarDesign {
  return { ...design, fixtures: design.fixtures.filter((f) => !pred(f)) };
}

export function setPanelRemoved(design: CarDesign, id: string, removed: boolean): CarDesign {
  const ids = new Set(design.body.removedPanels);
  if (removed) ids.add(id);
  else ids.delete(id);
  return { ...design, body: { ...design.body, removedPanels: [...ids] } };
}

export function addHole(design: CarDesign, shape: BodyHole['shape'], center: BodyHole['center']): { design: CarDesign; id: string } {
  const id = uniqueId('hole', design.body.holes.map((h) => h.id));
  const hole: BodyHole = { id, shape, center: { ...center }, size: shape === 'circle' ? [0.18, 0.18] : [0.28, 0.14], rotation: 0, corner: shape === 'slot' ? 1 : 0.2, mirror: false, rim: 0.012 };
  return { design: { ...design, body: { ...design.body, holes: [...design.body.holes, hole] } }, id };
}

export function withHole(design: CarDesign, id: string, patch: Partial<BodyHole>): CarDesign {
  return { ...design, body: { ...design.body, holes: design.body.holes.map((h) => {
    if (h.id !== id) return h;
    let loop = patch.loop ?? h.loop;
    if (!patch.loop && (patch.shape ?? h.shape) === 'polygon') {
      loop = loop ?? [[h.center.u - 0.025, h.center.v - 0.02], [h.center.u + 0.025, h.center.v - 0.02], [h.center.u + 0.025, h.center.v + 0.02], [h.center.u - 0.025, h.center.v + 0.02]];
      loop = loop.map(([u, v]) => [Math.max(0, Math.min(1, (patch.center?.u ?? h.center.u) + (u - h.center.u) * (patch.size ? patch.size[0] / h.size[0] : 1))), Math.max(0, Math.min(1, (patch.center?.v ?? h.center.v) + (v - h.center.v) * (patch.size ? patch.size[1] / h.size[1] : 1)))]);
    }
    return { ...h, ...patch, ...(loop ? { loop } : {}) };
  }) } };

}

export function duplicateHole(design: CarDesign, id: string): { design: CarDesign; id: string } {
  const src = design.body.holes.find((h) => h.id === id);
  if (!src) return { design, id };
  const nid = uniqueId('hole', design.body.holes.map((h) => h.id));
  const copy: BodyHole = { ...src, id: nid, center: { u: Math.min(1, src.center.u + 0.025), v: src.center.v }, size: [...src.size], loop: src.loop?.map(([u, v]) => [Math.min(1, u + 0.025), v]) as [number, number][] | undefined };
  return { design: { ...design, body: { ...design.body, holes: [...design.body.holes, copy] } }, id: nid };
}

export function removeHole(design: CarDesign, id: string): CarDesign {
  return { ...design, body: { ...design.body, holes: design.body.holes.filter((h) => h.id !== id) } };
}

/** Body-only preset replacement. Mechanical systems, fixtures and paint retain their identities. */
export function changeBodyType(design: CarDesign, template: string): CarDesign {
  if (!bodyMod.BODY_TYPES.some((b) => b.id === template)) return design;
  return { ...design, meta: { ...design.meta, bodyStyle: bodyMod.BODY_TYPES.find((b) => b.id === template)!.label },
    body: { ...design.body, template, values: bodyMod.bodyPreset(template), sculpt: { topology: design.body.sculpt.topology, offsets: {} }, cuts: [], removedPanels: [], holes: [], selections: [], morphs: [], lines: [] } };
}
