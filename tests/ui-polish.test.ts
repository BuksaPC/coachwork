import { describe, expect, it } from 'vitest';
import { engineParamDefs, buildEngineMeshes, simulateEngine } from '../src/engine';
import { bodyParamDefs } from '../src/body';
import { chassisParamDefs, drivetrainParamDefs } from '../src/beamng';
import { wheelParamDefs, interiorParamDefs, paintParamDefs } from '../src/parts';
import { FIXTURE_TYPES } from '../src/parts/fixtures';
import { meshBounds } from '../src/core/mesh';
import { defaultsOf } from '../src/core/params';
import { HELP_TEXT, helpFor } from '../src/ui/help-text';
import { engineSizeReadout } from '../src/ui/engine-size';
import { withEssentials, ESSENTIALS_GROUP } from '../src/ui/components/ParamPanel';

const base = { ...defaultsOf(engineParamDefs), 'bottom.sizing': 'boreStroke' } as Record<string, string | number | boolean>;
const size = (v: Record<string, string | number | boolean>) => {
  const b = meshBounds(buildEngineMeshes(v));
  return { x: b.max[0] - b.min[0], y: b.max[1] - b.min[1], z: b.max[2] - b.min[2] };
};

describe('engine mesh follows the size settings', () => {
  it('grows with bore, stroke and cylinder count', () => {
    const ref = size(base);
    const wide = size({ ...base, 'bottom.bore': 0.11 });
    expect(wide.y).toBeGreaterThan(ref.y + 0.01); // longer along the crank: bigger cylinder spacing
    const long = size({ ...base, 'bottom.stroke': 0.11 });
    expect(long.z).toBeGreaterThan(ref.z + 0.01); // taller: longer stroke
    const six = size({ ...base, 'layout.cylinders': 6 });
    expect(six.y).toBeGreaterThan(ref.y + 0.1);
  });
});

describe('help text', () => {
  const sets: [string, { id: string; help?: string }[]][] = [
    ['engine', engineParamDefs], ['body', bodyParamDefs], ['chassis', chassisParamDefs], ['drivetrain', drivetrainParamDefs],
    ['wheels', wheelParamDefs], ['interior', interiorParamDefs], ['paint', paintParamDefs],
    ...FIXTURE_TYPES.map((t) => [`fixture ${t.id}`, t.paramDefs] as [string, { id: string; help?: string }[]])
  ];
  it('every param of every module has help text', () => {
    const missing: string[] = [];
    for (const [name, defs] of sets) for (const d of defs) if (!HELP_TEXT[d.id] && !(d.help && d.help.length > 60)) missing.push(`${name}:${d.id}`);
    expect(missing).toEqual([]);
  });
  it('texts are non-trivial and prefer a long def.help', () => {
    for (const [id, t] of Object.entries(HELP_TEXT)) expect(t.what.length, id).toBeGreaterThan(15);
    expect(helpFor({ id: 'x.unknown', help: 'abc' })?.what).toBe('abc');
    expect(helpFor({ id: 'misc.redline' })?.what).toMatch(/engine speed/i);
  });
});

describe('engine size readout and essentials', () => {
  it('bore/stroke mode shows displacement, ratio and per-cylinder volume', () => {
    const r = engineSizeReadout({ ...base, 'bottom.bore': 0.086, 'bottom.stroke': 0.086, 'layout.cylinders': 4 });
    expect(r.mode).toBe('boreStroke');
    expect(r.litres).toBeCloseTo(2.0, 1);
    expect(r.ratio).toBeCloseTo(1, 2);
    expect(r.perCylinderCc).toBeCloseTo(r.litres * 1000 / 4, 3);
    expect(r.litres).toBeCloseTo(simulateEngine({ ...base, 'bottom.bore': 0.086, 'bottom.stroke': 0.086, 'layout.cylinders': 4 }).displacementL, 2);
  });
  it('displacement mode shows derived bore and stroke', () => {
    const r = engineSizeReadout({ ...base, 'bottom.sizing': 'displacement', 'bottom.displacement': 3.0, 'bottom.ratio': 1, 'layout.cylinders': 6 });
    expect(r.litres).toBeCloseTo(3.0, 2);
    expect(r.boreMm).toBeCloseTo(r.strokeMm, 3);
    expect(r.mode).toBe('displacement');
  });
  it('essentials move to a leading group', () => {
    const defs = withEssentials(engineParamDefs, ['misc.redline', 'layout.cylinders']);
    expect(defs[0].id).toBe('misc.redline');
    expect(defs[0].group).toBe(ESSENTIALS_GROUP);
    expect(defs.filter((d) => d.id === 'misc.redline')).toHaveLength(1);
  });
});
