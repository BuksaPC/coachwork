import { describe, expect, it } from 'vitest';
import { GUIDE_STEPS, nextOpenStep, stepDone, undrawnRoles } from '../src/body/blueprint-guide';
import { roleInfo } from '../src/body/blueprint-roles';
import { addDrawnLine } from '../src/ui/state/blueprint-ops';
import { startFromBlank } from '../src/body/blueprint-start';
import { createDefaultDesign } from '../src/core/pipeline';
import { calibrateStencil, calibrateStencilToWheels, fitSize, stencilOf } from '../src/ui/reference/stencil';
import { planeToPixel } from '../src/core/reference-calibration';
import { newReference } from '../src/ui/reference/reference';

describe('guide steps', () => {
  it('only name real roles, each drawn in the view of its step, with an example per role', () => {
    for (const s of GUIDE_STEPS.filter((x) => !x.setup)) {
      expect(s.roles.length).toBeGreaterThan(0);
      for (const r of s.roles) {
        const info = roleInfo(r);
        expect(info, r).toBeDefined();
        expect(info!.views, `${s.id}/${r}`).toContain(s.view);
        expect(s.example[r], `${s.id}/${r} example`).toBeTruthy();
      }
    }
    const ids = GUIDE_STEPS.flatMap((s) => s.roles);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('covers every line the dimension inference reads (arches, profile top, plan, cabin section) as required steps', () => {
    const required = new Set(GUIDE_STEPS.filter((s) => !s.optional).flatMap((s) => s.roles));
    for (const id of ['archF', 'archR', 'top', 'belt', 'rocker', 'wsSide', 'rwSide', 'plan', 'secM', 'secF', 'secR']) expect(required.has(id), id).toBe(true);
  });
  it('step completion follows the drawn lines', () => {
    const d = addDrawnLine(startFromBlank(createDefaultDesign()), 'archF', [{ h: -1.7, v: 0.2 }, { h: -1.3, v: 0.68 }, { h: -0.95, v: 0.2 }], 'side').design;
    const drawn = new Set(d.body.blueprint!.curves.map((c) => c.id));
    const wheels = GUIDE_STEPS.findIndex((x) => x.id === 'wheels');
    expect(GUIDE_STEPS[0].setup).toBe(true);
    expect(nextOpenStep(drawn, 0)).toBe(wheels);
    expect(undrawnRoles(GUIDE_STEPS[wheels], drawn)).toEqual(['archR']);
    expect(stepDone(GUIDE_STEPS[wheels], drawn)).toBe(false);
    drawn.add('archR');
    expect(nextOpenStep(drawn, 0)).toBe(wheels + 1);
  });
});

describe('stencil', () => {
  it('downscales to at most 2048 px and never upscales', () => {
    expect(fitSize(4096, 2048)).toEqual({ width: 2048, height: 1024 });
    expect(fitSize(1000, 500)).toEqual({ width: 1000, height: 500 });
    expect(fitSize(1500, 3000)).toEqual({ width: 1024, height: 2048 });
  });
  it('two-point calibration makes the clicked pair the real distance apart and keeps the first point fixed', () => {
    const r = newReference({ name: 'a', dataUrl: 'x', width: 1000, height: 500, view: 'side' }, 'r1');
    const a = { h: -1.0, v: 0.3 }, b = { h: 0.5, v: 0.32 };
    const patch = calibrateStencil(r, a, b, 2.6)!;
    expect(patch).toBeTruthy();
    const cal = { ...r, ...patch };
    const pa = planeToPixel(r, a.h, a.v), pb = planeToPixel(r, b.h, b.v);
    const qa = planeToPixel(cal, a.h, a.v);
    // same image pixel is now `metres` wide between the two clicked pixels
    expect(Math.abs(pb.x - pa.x) * patch.scale!).toBeCloseTo(2.6, 6);
    // the first clicked pixel still sits at the first clicked point
    const back = { h: cal.offset[0] + (pa.x - cal.width / 2) * patch.scale!, v: cal.offset[1] - (pa.y - cal.height / 2) * patch.scale! };
    expect(back.h).toBeCloseTo(a.h, 6); expect(back.v).toBeCloseTo(a.v, 6);
    expect(qa.x).toBeCloseTo(pa.x, 6);
  });
  it('wheelbase calibration also puts the clicked wheel centres on the car wheels', () => {
    const r = newReference({ name: 'a', dataUrl: 'x', width: 1000, height: 500, view: 'side' }, 'r1');
    const a = { h: -0.4, v: 0.9 }, b = { h: 0.7, v: 0.95 }; // the two wheel centres, as they appear before calibrating
    const front = { h: -1.42, v: 0.33 }, rear = { h: 1.42, v: 0.33 };
    const patch = calibrateStencilToWheels(r, a, b, front, rear)!, cal = { ...r, ...patch };
    const pa = planeToPixel(r, a.h, a.v), pb = planeToPixel(r, b.h, b.v);
    const at = (p: { x: number; y: number }) => ({ h: cal.offset[0] + (p.x - cal.width / 2) * patch.scale!, v: cal.offset[1] - (p.y - cal.height / 2) * patch.scale! });
    expect(at(pa).h).toBeCloseTo(front.h, 6); expect(at(pb).h).toBeCloseTo(rear.h, 6);
    expect((at(pa).v + at(pb).v) / 2).toBeCloseTo(0.33, 6);
    // clicked right wheel first: the left one is still the front wheel
    const swapped = { ...r, ...calibrateStencilToWheels(r, b, a, front, rear)! };
    expect(swapped.offset[0]).toBeCloseTo(cal.offset[0], 6);
  });
  it('refuses bad input', () => {
    const r = newReference({ name: 'a', dataUrl: 'x', width: 1000, height: 500, view: 'side' }, 'r1');
    expect(calibrateStencil(r, { h: 0, v: 0 }, { h: 0.0001, v: 0 }, 2)).toBeNull();
    expect(calibrateStencil(r, { h: 0, v: 0 }, { h: 1, v: 0 }, 0)).toBeNull();
    expect(stencilOf([{ ...r, visible: false }], 'side')).toBeUndefined();
  });
});
