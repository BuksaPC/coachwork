/** Pure helpers that produce new designs. */
import * as bodyMod from '../../body';
import { optionalExport } from './optional';
import * as partsMod from '../../parts';
import type { CarDesign, FixtureInstance, PanelCut, Values } from '../../core/design';
import { createDefaultDesign } from '../../core/pipeline';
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
      return { ...design, engines: design.engines.map((e) => (e.id === t.id ? { ...e, values: { ...e.values, [id]: value } } : e)) };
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
  const copy: FixtureInstance = { ...src, id: nid, values: { ...src.values }, anchor: { u: Math.min(1, src.anchor.u + 0.03), v: src.anchor.v }, scale: [...src.scale] };
  return { design: { ...design, fixtures: [...design.fixtures, copy] }, id: nid };
}

export function removeFixture(design: CarDesign, id: string): CarDesign {
  return { ...design, fixtures: design.fixtures.filter((f) => f.id !== id) };
}

/** Optional additive export of src/parts: starter fixtures for a body template. */
export function starterFixtures(template: string): FixtureInstance[] {
  const fn = optionalExport<(t: string) => unknown>(partsMod, 'defaultFixtures');
  if (!fn) return [];
  try {
    const r = fn(template);
    return Array.isArray(r) ? (r as FixtureInstance[]) : [];
  } catch {
    return [];
  }
}

export function newCar(template: string): CarDesign {
  const base = createDefaultDesign(template);
  const label = bodyMod.BODY_TYPES.find((b) => b.id === template)?.label ?? template;
  return { ...base, meta: { ...base.meta, name: `Untitled ${label}`, bodyStyle: label }, fixtures: starterFixtures(template) };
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
