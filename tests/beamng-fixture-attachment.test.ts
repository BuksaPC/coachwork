import { describe, expect, it } from 'vitest';
import type { FixtureInstance } from '../src/core/design';
import type { Vec3 } from '../src/core/mesh';
import { box } from '../src/core/shapes';
import { buildVehicle, dropTest, lintVehicle, loadVehicle, settleTest } from '../src/beamng';
import { mockInput } from './beamng-fixtures';

function fixture(id: string, type = 'grille', mirror = false): FixtureInstance {
  // Deliberately unrelated anchor: the final translated geometry determines the mounting panel.
  return { id, type, anchor: { u: 0.01, v: 0.5 }, offset: 0, rotation: 0, scale: [1, 1, 1], mirror, values: {} };
}

function installed(id: string, type: string, lo: Vec3, hi: Vec3, mirror = false) {
  const input = mockInput();
  input.design.fixtures = [fixture(id, type, mirror)];
  const part = type === 'spoiler' ? 'aero' : 'body';
  input.meshes.push(box(`fx_${id}_skin`, part, 'trim_black', lo, hi));
  if (mirror) input.meshes.push(box(`fx_${id}_m_skin`, part, 'trim_black', [-hi[0], lo[1], lo[2]], [-lo[0], hi[1], hi[2]]));
  return input;
}

const errors = (v: ReturnType<typeof buildVehicle>) => lintVehicle(v).filter((i) => i.level === 'error');

describe('freely moved fixture attachments', () => {
  it('attaches a grille moved onto the hood to the hood flexbody group, not its old nose anchor', () => {
    const v = buildVehicle(installed('moved', 'grille', [-0.12, -1.6, 0.79], [0.12, -1.4, 0.82]));
    expect(errors(v)).toEqual([]);
    expect(v.flexbodies.fx_moved_skin).toBe('cw_mock_hood');
    const loaded = loadVehicle(v.files, 'default.pc');
    expect(loaded.allParts.cw_mock_fx_grilles).toBeTruthy();
  });

  it('chooses each mirrored half independently, so door fixtures follow their own opening door', () => {
    const v = buildVehicle(installed('pair', 'badge', [0.93, -0.3, 0.5], [0.96, -0.1, 0.65], true));
    expect(errors(v)).toEqual([]);
    expect(v.flexbodies.fx_pair_skin).toBe('cw_mock_door_FL');
    expect(v.flexbodies.fx_pair_m_skin).toBe('cw_mock_door_FR');
  });

  it('anchors moved light emitters to the same panel as their visible lens', () => {
    const input = installed('lamps', 'headlight', [0.93, -0.3, 0.5], [0.96, -0.1, 0.65], true);
    for (const mesh of input.meshes.filter((m) => m.name.startsWith('fx_lamps_'))) mesh.material = 'light_head';
    const v = buildVehicle(input);
    expect(errors(v)).toEqual([]);
    const parts = JSON.parse(v.files['cw_mock_fixtures.jbeam']) as Record<string, { props?: unknown[][] }>;
    const emitters = Object.values(parts).flatMap((p) => p.props ?? []).filter((r) => r[1] === 'SPOTLIGHT');
    expect(emitters.length).toBe(6);
    for (const row of emitters) {
      const position = (row[12] as { baseTranslationGlobal: { x: number } }).baseTranslationGlobal;
      for (const ref of row.slice(2, 5)) expect(ref).toMatch(position.x > 0 ? /^pdoorfl/ : /^pdoorfr/);
    }
  });

  it('falls back to actual surviving skin when a nearby panel is removed', () => {
    const input = installed('moved', 'grille', [-0.12, -1.6, 0.79], [0.12, -1.4, 0.82]);
    input.design.body.removedPanels = ['hood'];
    const v = buildVehicle(input);
    expect(errors(v)).toEqual([]);
    expect(v.flexbodies.fx_moved_skin).not.toBe('cw_mock_hood');
    expect(loadVehicle(v.files, 'default.pc').errors).toEqual([]);
  });

  it('keeps breakable aero cages but mounts them to the actual supporting panel, stable through settle/drop', () => {
    const v = buildVehicle(installed('moved', 'spoiler', [-0.3, -1.65, 0.82], [0.3, -1.4, 0.9]));
    expect(errors(v)).toEqual([]);
    expect(v.flexbodies.fx_moved_skin).toMatch(/^cw_mock_fx_spoilers_/);
    const loaded = loadVehicle(v.files, 'default.pc');
    const mounts = loaded.beams.filter((b) => b.breakGroups.some((g) => /fx_spoilers.*_mount$/.test(g)));
    expect(mounts.length).toBe(12);
    for (const mount of mounts) expect(mount.b).toMatch(/^phood/);
    expect(settleTest(v, 2).stable).toBe(true);
    const drop = dropTest(v, 0.5);
    expect(drop.brokenBeams).toBe(0);
    expect(drop.maxSpeed).toBeLessThan(0.6);
  });
});
