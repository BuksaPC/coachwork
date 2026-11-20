import { describe, expect, it } from 'vitest';
import { engineDetails, engineParamDefs, simulateEngine } from '../src/engine';
import { defaultsOf } from '../src/core/params';
import type { Values } from '../src/core/design';

const defaults = defaultsOf(engineParamDefs);
const details = (v: Values) => engineDetails({ ...defaults, ...v });
const simulate = (v: Values) => simulateEngine({ ...defaults, ...v });
const point = (v: Values, rpm: number) => details(v).points.find(p => p.rpm === rpm)!;

// These are generic hardware sweeps, independent of names and reference ratings.
describe('engine calibration physics guardrails', () => {
  it.each([
    ['cast', 'cast', 'cast', 20.5],
    ['forged', 'forged', 'hypereutectic', 24],
    ['forged', 'forged', 'forged', 26],
    ['forged', 'titanium', 'hypereutectic', 27.36],
    ['forged', 'titanium', 'forged', 28],
    ['cast', 'titanium', 'forged', 20.5],
    ['billet', 'titanium', 'cast', 20.5]
  ] as const)('%s crank / %s rods / %s pistons retains its assembly speed rating', (crank, rods, pistons, speed) => {
    const d = details({
      'bottom.stroke': 0.09, 'bottom.customRod': true, 'bottom.rodLength': 0.1566,
      'bottom.crank': crank, 'bottom.rods': rods, 'bottom.pistons': pistons,
      'top.valvetrain': 'pneumatic', 'misc.tune': 1
    });
    expect(d.mechLimit * d.cfg.stroke / 30).toBeCloseTo(speed, 5);
  });

  it('explicit cam duration and lift are not retuned by spring selection or the limiter', () => {
    const cam: Values = {
      'top.customCam': true, 'top.intakeDuration': 250, 'top.exhaustDuration': 254,
      'top.lift': 0.012, 'top.vvt': 'both', 'misc.redline': 6500
    };
    expect(simulate({ ...cam, 'top.springs': 'race' }).peakPower)
      .toEqual(simulate({ ...cam, 'top.springs': 'stock' }).peakPower);
    expect(details({ ...cam, 'top.springs': 'race' }).floatLimit)
      .toBeGreaterThan(details({ ...cam, 'top.springs': 'stock' }).floatLimit);
    const named: Values = { 'top.cam': 'sport', 'top.springs': 'race', 'top.vvt': 'both' };
    expect(point({ ...named, 'misc.redline': 7000 }, 5000).ve)
      .toBe(point({ ...named, 'misc.redline': 9500 }, 5000).ve);
  });

  it('dual-phasing filling recovery needs real phasing range', () => {
    const cam: Values = { 'top.cam': 'sport', 'top.vvt': 'both' };
    expect(point(cam, 5000).ve).toBeGreaterThan(point({ ...cam, 'top.vvtRange': 0 }, 5000).ve);
    expect(point({ ...cam, 'top.vvtRange': 0 }, 5000).ve)
      .toBe(point({ ...cam, 'top.vvt': 'none' }, 5000).ve);
  });

  const turbo: Values = {
    'bottom.stroke': 0.09, 'bottom.compression': 9, 'bottom.pistons': 'forged',
    'top.cam': 'sport', 'top.springs': 'stiff', 'top.vvl': true, 'top.vvt': 'both',
    'ind.aspiration': 'twin_scroll', 'ind.turboSize': 0.054, 'ind.turboAR': 0.75,
    'ind.boost': 2, 'ind.intercooler': 'water_air', 'fuel.type': 'race110', 'misc.redline': 7500
  };
  it('a high-flow divided turbine sustains boost, but a smaller wheel still chokes', () => {
    expect((point(turbo, 6750).pr - 1) * 1.01325).toBeGreaterThan(1.8);
    expect(point({ ...turbo, 'ind.turboSize': 0.04 }, 6750).pr).toBeLessThan(point(turbo, 6750).pr);
    expect(point({ ...turbo, 'ind.turboSize': 0.07 }, 2500).boost.spool)
      .toBeLessThan(point(turbo, 2500).boost.spool);
  });

  it('valve-flow recovery never invents unlimited compressor mass flow', () => {
    const d = details({
      ...turbo, 'ind.boost': 5, 'top.customCam': true, 'top.lift': 0.018,
      'top.intakeDuration': 280, 'top.exhaustDuration': 284
    });
    const capacity = 0.36 * (d.cfg.turboD / 0.05) ** 2.1 * Math.sqrt(d.cfg.x.trim / 55);
    for (const p of d.points) expect(p.mdotAir).toBeLessThanOrEqual(capacity);
  });

  it('strong production pressure ratings still warn on excessive boost', () => {
    const s = simulate({ ...turbo, 'ind.turboSize': 0.06, 'ind.boost': 3 });
    expect(s.warnings.join(' ')).toMatch(/Peak cylinder pressure/);
  });

  it('dry-sump scavenging primarily recovers high-speed windage, not low-speed friction', () => {
    const engine: Values = { 'misc.redline': 9000, 'bottom.stroke': 0.09 };
    const gain = (rpm: number) => point({ ...engine, 'misc.lube': 'wet' }, rpm).fmepBar
      - point({ ...engine, 'misc.lube': 'dry' }, rpm).fmepBar;
    expect(gain(8000)).toBeGreaterThan(gain(4000) + 0.5);
    expect(point({ ...engine, 'misc.lube': 'dry' }, 8000).fmepBar).toBeGreaterThan(0.5);
  });
});
