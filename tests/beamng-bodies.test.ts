import { describe, expect, it } from 'vitest';
import { BODY_TYPES, bodyPreset } from '../src/body';
import { buildCar, createDefaultDesign } from '../src/core/pipeline';
import { driveTest, dropTest, loadVehicle, settleTest } from '../src/beamng';
import type { BuiltCar } from '../src/core/contracts';

const DOORS = ['2', '4', 'none'] as const;
const PLACEMENTS = ['front', 'mid', 'rear'] as const;

function build(type: string, doors: string, placement: string): BuiltCar {
  const d = createDefaultDesign(type);
  d.body.values = { ...d.body.values, 'layout.doors': doors, 'layout.enginePlacement': placement };
  return buildCar(d);
}
const errorsOf = (car: BuiltCar) => car.vehicle.issues.filter((i) => i.level === 'error').map((i) => `${i.where}: ${i.message}`);
/** The body type's own door count (what users get by default). */
const ownDoors = (type: string) => String(bodyPreset(type)['layout.doors'] ?? '2');

/** Real body module: every body type × door count × engine placement is lint-clean and settles at design height. */
describe.each(BODY_TYPES.map((b) => [b.id]))('real body %s', (type) => {
  it.each(DOORS.flatMap((d) => PLACEMENTS.map((p) => [d, p])))('doors %s, %s engine: lint clean, settles within ±5 mm', (doors, placement) => {
    const car = build(type, doors, placement);
    expect(errorsOf(car)).toEqual([]);
    const s = settleTest(car.vehicle, 2);
    expect(s.stable, JSON.stringify(s)).toBe(true);
    const m = /front sag ([-\d.]+) mm, rear sag ([-\d.]+) mm/.exec(s.notes[0])!;
    expect(Math.abs(Number(m[1])), s.notes[0]).toBeLessThan(5);
    expect(Math.abs(Number(m[2])), s.notes[0]).toBeLessThan(5);
  });
  it.each(PLACEMENTS.map((p) => [p]))('own door count, %s engine: drives forward and survives a 0.5 m drop', (placement) => {
    const car = build(type, ownDoors(type), placement);
    const d = driveTest(car.vehicle, 2.5);
    expect(d.displacement[1]).toBeLessThan(-2);
    expect(Math.abs(d.displacement[0])).toBeLessThan(0.15 * Math.abs(d.displacement[1]));
    expect(d.upright).toBeGreaterThan(0.97);
    const p = dropTest(car.vehicle, 0.5);
    expect(p.ok).toBe(true);
    expect(p.brokenBeams).toBe(0);
    expect(p.maxSpeed, p.notes.join('; ')).toBeLessThan(0.6);
    expect(p.upright).toBeGreaterThan(0.97);
  });
  it('puts hinges on the hinge axis, latches away from it, and glass in the right groups', () => {
    const car = build(type, ownDoors(type), 'front');
    const vid = car.design.meta.vehicleId;
    const lv = loadVehicle(car.vehicle.files, 'default.pc');
    for (const p of car.body.panels) {
      const part = `${vid}_${p.id}`;
      expect(lv.activeParts, p.id).toContain(part);
      const own = [...lv.nodes.values()].filter((n) => n.part === part);
      const groups = new Set(lv.beams.filter((b) => b.part === part).flatMap((b) => b.breakGroups));
      if (p.hingeAxis && p.hinge !== 'none') {
        // two hinge nodes on the axis endpoints, each pinned to the body by a hinge break group
        for (const [i, end] of p.hingeAxis.entries()) {
          const h = lv.nodes.get(`p${p.id.replace(/[^A-Za-z0-9]/g, '').toLowerCase()}h${i + 1}`)!;
          expect(h, `${p.id} hinge ${i + 1}`).toBeTruthy();
          expect(Math.hypot(h.pos[0] - end[0], h.pos[1] - end[1], Math.max(0.03, h.pos[2]) - Math.max(0.03, end[2])), p.id).toBeLessThan(0.02);
        }
        expect(groups).toContain(`${vid}_${p.id}_hinge_a`);
        expect(groups).toContain(`${vid}_${p.id}_hinge_b`);
        expect(groups).toContain(`${vid}_${p.id}_latch`);
        // latch nodes are on the far side of the panel from the hinge line
        const [a, b] = p.hingeAxis;
        const distToAxis = (q: number[]) => {
          const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
          const aq = [q[0] - a[0], q[1] - a[1], q[2] - a[2]];
          const t = (aq[0] * ab[0] + aq[1] * ab[1] + aq[2] * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2);
          return Math.hypot(aq[0] - t * ab[0], aq[1] - t * ab[1], aq[2] - t * ab[2]);
        };
        const latchNodes = new Set(lv.beams.filter((x) => x.breakGroups.includes(`${vid}_${p.id}_latch`)).map((x) => (own.some((n) => n.id === x.a) ? x.a : x.b)));
        const farthest = Math.max(...own.map((n) => distToAxis(n.pos)));
        for (const id of latchNodes) expect(distToAxis(lv.nodes.get(id)!.pos), `${p.id} latch ${id}`).toBeGreaterThan(0.6 * farthest);
      } else {
        expect(groups).toContain(`${vid}_${p.id}_mount`);
      }
    }
    // glass: fixed glass follows the body, glass on a panel (door glass, rear hatch glass) follows that panel
    for (const m of car.meshes.filter((x) => x.material === 'glass' || x.material === 'glass_tinted')) {
      const expected = m.part === 'glass' || m.part === 'body' || m.part === 'interior' ? `${vid}_body` : `${vid}_${m.part}`;
      expect(car.vehicle.flexbodies[m.name], m.name).toBe(expected);
    }
  });
});

describe('installed fixtures become removable parts', () => {
  it('one slot per category, aero pieces on breakable node boxes, settles and survives a drop', async () => {
    const { FIXTURE_TYPES } = await import('../src/parts');
    const { defaultsOf } = await import('../src/core/params');
    const d = createDefaultDesign('coupe');
    const inst = (id: string, type: string, u: number, v: number, mirror: boolean) => ({
      id,
      type,
      values: defaultsOf(FIXTURE_TYPES.find((t) => t.id === type)!.paramDefs),
      anchor: { u, v },
      offset: 0,
      rotation: 0,
      scale: [1, 1, 1] as [number, number, number],
      mirror
    });
    d.fixtures = [inst('wing1', 'spoiler', 0.93, 0.5, false), inst('hl', 'headlight', 0.04, 0.32, true), inst('skirt', 'side_skirt', 0.5, 0.13, true), inst('badge1', 'badge', 0.98, 0.5, false)];
    const car = buildCar(d);
    const v = car.vehicle;
    expect(errorsOf(car)).toEqual([]);
    const vid = d.meta.vehicleId;
    const main = JSON.parse(v.files[`${vid}.jbeam`])[vid];
    const slots = (main.slots as unknown[][]).map((r) => String(r[0]));
    for (const c of ['spoilers', 'front_lights', 'side_skirts', 'plates_badges']) expect(slots).toContain(`${vid}_fx_${c}`);
    const fxMeshes = car.meshes.filter((m) => m.name.startsWith('fx_'));
    expect(fxMeshes.length).toBeGreaterThan(0);
    for (const m of fxMeshes) {
      const g = v.flexbodies[m.name];
      if (m.name.startsWith('fx_wing1_') || m.name.startsWith('fx_skirt_')) expect(g, m.name).toMatch(new RegExp(`^${vid}_fx_`));
      else if (m.name.startsWith('fx_hl_')) expect(g, m.name).toBe(`${vid}_bumper_F`);
      else expect(g, m.name).toBe(`${vid}_trunk`);
    }
    const lv = loadVehicle(v.files, 'default.pc');
    expect(lv.beams.some((b) => b.breakGroups.some((g) => /fx_spoilers.*_mount$/.test(g)))).toBe(true);
    // removing the spoiler in a config still loads cleanly
    const pc = JSON.parse(v.files['default.pc']);
    pc.parts[`${vid}_fx_spoilers`] = '';
    const files = { ...v.files, 'nospoiler.pc': JSON.stringify(pc) };
    expect(loadVehicle(files, 'nospoiler.pc').errors).toEqual([]);
    expect(settleTest(v, 2).stable).toBe(true);
    const p = dropTest(v, 0.5);
    expect(p.brokenBeams).toBe(0);
    // The skirt's ~16 kg sits on stiff sill mounts, so the drivetrain ring-down after the drop is slower than with no
    // fixtures: at 2.5 s the transmission node still moves at 0.5-0.7 m/s depending on a 1-2 cm blend shift (the skirt
    // alone gave 0.58 before blending, 0.33 with no fixtures). Nothing breaks and the ring-down decays to ~0.1 m/s by 6 s
    // exactly like the bare car, so assert the settled state rather than a snapshot of a still-decaying oscillation.
    const settled = dropTest(v, 0.5, 4);
    expect(settled.brokenBeams).toBe(0);
    expect(settled.maxSpeed, settled.notes.join('; ')).toBeLessThan(0.6);
    expect(dropTest(v, 0.5, 6).maxSpeed).toBeLessThan(0.2);
  });
});
