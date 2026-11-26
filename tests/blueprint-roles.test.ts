import { describe, expect, it } from 'vitest';
import { ALL_BLUEPRINT_CURVES } from '../src/body/blueprint';
import { OPENINGS } from '../src/body/blueprint-opening-defs';
import { PANEL_LINE_DEFS } from '../src/body/panel-line-defs';
import { CATEGORIES, EDITOR_BG, ROLES, colorDistance, contrastRatio, importantRoles, rolesForView, roleInfo, viewName } from '../src/body/blueprint-roles';
import { HELP_TEXT } from '../src/ui/help-text';
import { createDefaultDesign } from '../src/core/pipeline';
import { addDrawnLine, allCurves, curveOfRole, deleteCurve, reassignRole, startFromTemplate, storedH } from '../src/ui/state/blueprint-ops';
import type { CarDesign } from '../src/core/design';

const sedan = startFromTemplate(createDefaultDesign('coupe'), 'sedan');
const without = (d: CarDesign, id: string) => deleteCurve(d, id);
const keys = (o: object) => Object.keys(o).sort().join(',');

describe('blueprint role registry', () => {
  const ids = [...ALL_BLUEPRINT_CURVES.map((c) => c.id), ...PANEL_LINE_DEFS.map((c) => c.id)];
  it('covers every curve id exactly once', () => {
    expect(ROLES.map((r) => r.id).sort()).toEqual([...ids].sort());
    expect(new Set(ROLES.map((r) => r.id)).size).toBe(ROLES.length);
    for (const r of ROLES) expect(CATEGORIES.some((c) => c.id === r.category), r.id).toBe(true);
  });
  it('gives every role its own colour, clearly different within a view', () => {
    expect(new Set(ROLES.map((r) => r.color.toLowerCase())).size).toBe(ROLES.length);
    for (const view of ['side', 'top', 'front', 'rear'] as const) {
      const rs = rolesForView(view);
      for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) expect(colorDistance(rs[i].color, rs[j].color), `${rs[i].id} / ${rs[j].id}`).toBeGreaterThan(20);
    }
    for (let i = 0; i < ROLES.length; i++) for (let j = i + 1; j < ROLES.length; j++) expect(colorDistance(ROLES[i].color, ROLES[j].color), `${ROLES[i].id} / ${ROLES[j].id}`).toBeGreaterThan(10);
  });
  it('reads on the dark editor background', () => {
    for (const r of ROLES) expect(contrastRatio(r.color, EDITOR_BG), r.id).toBeGreaterThan(3);
  });
  it('marks closed roles and suggests roles that exist', () => {
    expect(ROLES.filter((r) => r.closed).map((r) => r.id).sort()).toEqual(['doorF', 'doorR', 'dloF', 'dloQ', 'dloR', 'rwRear', 'wsFront', ...OPENINGS.map((o) => o.id)].sort());
    for (const t of ['sedan', 'coupe', 'pickup']) for (const id of importantRoles(t)) expect(roleInfo(id), id).toBeDefined();
  });
  it('has help text for the new controls', () => {
    for (const k of ['blueprint.draw', 'blueprint.rolePicker', 'blueprint.role', 'blueprint.legend', 'blueprint.missing']) expect(HELP_TEXT[k]?.what.length, k).toBeGreaterThan(15);
  });
});

describe('drawing a line and giving it a role', () => {
  // the line is drawn in the view plane (rear view: plane h = -x), as the editor clicks it
  const plane = (view: 'side' | 'top' | 'front' | 'rear', c: { points: { h: number; v: number }[] }) => c.points.map((p) => ({ h: storedH(view, p.h), v: p.v }));
  const dropLoop = (pts: { h: number; v: number }[]) => [...pts, pts[0]]; // user clicks back on the first point

  for (const role of ROLES) {
    it(`${role.id}: drawn line equals an extracted curve in structure`, () => {
      const ref = curveOfRole(sedan.body.blueprint, role.id);
      if (!ref) return; // roles the template does not extract (none for the sedan) have nothing to compare with
      const d0 = without(sedan, role.id);
      expect(curveOfRole(d0.body.blueprint, role.id)).toBeUndefined();
      // scramble the click order a little for outlines: they must come back ordered along the car
      const r = addDrawnLine(d0, role.id, role.closed ? dropLoop(plane(role.views[0], ref)) : plane(role.views[0], ref), role.views[0]);
      expect(r.error).toBeUndefined();
      const got = curveOfRole(r.design.body.blueprint, role.id)!;
      expect(keys(got)).toBe(keys(ref));
      expect(got.view).toBe(ref.view);
      expect(got.row).toBe(ref.row);
      expect(got.station).toBe(ref.station);
      expect(got.points.length).toBe(ref.points.length);
      expect(JSON.stringify(got.points)).toBe(JSON.stringify(ref.points.map((p) => ({ h: p.h, v: p.v })))); // clicked points carry no corner flags
      const inPanel = !!r.design.body.blueprint!.panelLines?.some((c) => c.id === role.id);
      expect(inPanel).toBe(role.store === 'panelLines');
      expect(allCurves(r.design.body.blueprint!).filter((c) => c.id === role.id)).toHaveLength(1);
    });
  }

  it('asks before replacing an existing role and replaces with the flag', () => {
    const ref = curveOfRole(sedan.body.blueprint, 'belt')!;
    const pts = plane('side', ref).map((p) => ({ h: p.h, v: p.v + 0.05 }));
    const r = addDrawnLine(sedan, 'belt', pts, 'side');
    expect(r.exists).toBe(true);
    expect(r.design).toBe(sedan);
    const r2 = addDrawnLine(sedan, 'belt', pts, 'side', true);
    expect(r2.replaced).toBe(true);
    expect(curveOfRole(r2.design.body.blueprint, 'belt')!.points[2].v).toBeCloseTo(ref.points[2].v + 0.05, 4);
  });
  it('refuses a role of another view and too few points; orders outlines and half curves', () => {
    const d0 = without(without(sedan, 'plan'), 'secM');
    expect(addDrawnLine(d0, 'plan', [{ h: 0.5, v: 0 }, { h: 0.7, v: 1 }, { h: 0.6, v: 2 }], 'side').error).toMatch(/top view/);
    expect(addDrawnLine(d0, 'plan', [{ h: 0.5, v: 0 }, { h: 0.7, v: 1 }], 'top').error).toMatch(/at least 3/);
    const plan = addDrawnLine(d0, 'plan', [{ h: -0.6, v: 2 }, { h: 0.5, v: -2 }, { h: 0.7, v: 0 }], 'top');
    expect(curveOfRole(plan.design.body.blueprint, 'plan')!.points.map((p) => [p.h, p.v])).toEqual([[0.5, -2], [0.7, 0], [0.6, 2]]);
    const sec = addDrawnLine(d0, 'secM', [{ h: 0.3, v: 1.4 }, { h: 0.7, v: 0.8 }, { h: 0.2, v: 0.2 }], 'front');
    expect(curveOfRole(sec.design.body.blueprint, 'secM')!.points.map((p) => [p.h, p.v])).toEqual([[0, 0.2], [0.7, 0.8], [0, 1.4]]);
  });
  it('a drawn line fits and builds like the extracted one', () => {
    const ref = curveOfRole(sedan.body.blueprint, 'top')!;
    const r = addDrawnLine(without(sedan, 'top'), 'top', plane('side', ref), 'side');
    expect(JSON.stringify(r.design.body.blueprint!.curves)).toBe(JSON.stringify(sedan.body.blueprint!.curves.map((c) => (c.id === 'top' ? { ...c, points: c.points.map((p) => ({ h: p.h, v: p.v })) } : c))));
  });
});

describe('reassigning a role', () => {
  it('moves the points to the new role, in the right array', () => {
    const d0 = without(sedan, 'rail');
    const r = reassignRole(d0, 'belt', 'rail');
    expect(r.error).toBeUndefined();
    expect(curveOfRole(r.design.body.blueprint, 'belt')).toBeUndefined();
    const rail = curveOfRole(r.design.body.blueprint, 'rail')!;
    expect(rail.row).toBe(curveOfRole(sedan.body.blueprint, 'rail')!.row);
    expect(rail.points.map((p) => [p.h, p.v])).toEqual(curveOfRole(sedan.body.blueprint, 'belt')!.points.map((p) => [p.h, p.v]));
    // an outline becomes a panel line (other array) and back
    const pl = reassignRole(without(sedan, 'pl.bumpFSide'), 'belt', 'pl.bumpFSide');
    expect(pl.design.body.blueprint!.panelLines!.some((c) => c.id === 'pl.bumpFSide')).toBe(true);
    expect(pl.design.body.blueprint!.curves.some((c) => c.id === 'belt')).toBe(false);
  });
  it('asks to replace a role that is already drawn', () => {
    const r = reassignRole(sedan, 'belt', 'shoulder');
    expect(r.exists).toBe(true);
    const r2 = reassignRole(sedan, 'belt', 'shoulder', true);
    expect(r2.error).toBeUndefined();
    expect(allCurves(r2.design.body.blueprint!).filter((c) => c.id === 'shoulder')).toHaveLength(1);
    expect(curveOfRole(r2.design.body.blueprint, 'belt')).toBeUndefined();
  });
  it('refuses other views, half-versus-full and closed-to-open changes with a message', () => {
    expect(reassignRole(sedan, 'belt', 'plan').error).toMatch(/top-view/);
    expect(reassignRole(sedan, 'secF', 'wsFront').error).toMatch(/half curve/);
    expect(reassignRole(without(sedan, 'secF'), 'wsFront', 'secF').error).toMatch(/full outline/);
    expect(reassignRole(without(sedan, 'belt'), 'dloF', 'belt').error).toMatch(/closed outline/);
    expect(reassignRole(sedan, 'belt', 'belt').error).toBeUndefined();
  });
  it('an open line becomes a closed outline by joining its ends', () => {
    const r = reassignRole(without(sedan, 'doorR'), 'belt', 'doorR');
    expect(r.error).toBeUndefined();
    expect(curveOfRole(r.design.body.blueprint, 'doorR')!.points.length).toBeGreaterThanOrEqual(3);
  });
});

describe('role descriptions', () => {
  it('gives every role a what / where / controls / tips text naming its view', () => {
    for (const r of ROLES) {
      const d = r.doc;
      expect(d, r.id).toBeDefined();
      for (const k of ['what', 'where', 'controls'] as const) expect(d[k].trim().length, `${r.id}.${k}`).toBeGreaterThan(30);
      expect(d.tips.length, r.id).toBeGreaterThanOrEqual(1);
      expect(d.tips.length, r.id).toBeLessThanOrEqual(3);
      for (const t of d.tips) expect(t.trim().length, r.id).toBeGreaterThan(10);
      expect(d.summary.length, r.id).toBeLessThan(120);
      expect(d.summary.length, r.id).toBeGreaterThan(10);
      expect(d.where.toLowerCase(), r.id).toContain(`${viewName(r.views[0]).toLowerCase()} view`);
      if (r.closed) expect(d.where.toLowerCase(), r.id).toMatch(/is a closed shape/); else expect(d.where.toLowerCase(), r.id).toMatch(/closed shape: no|open line/);
      if (r.half) expect(d.where.toLowerCase(), r.id).toContain('half curve');
    }
  });
});
