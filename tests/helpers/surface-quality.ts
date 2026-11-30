/** Objective outer-skin quality of a built body: region smoothness metrics, defect counts and fidelity to the drawn lines. */
import type { CarDesign } from '../../src/core/design';
import { blueprintFidelity } from '../../src/body/blueprint-fidelity';
import { blueprintDefects } from '../../src/body/blueprint-defects';
import { buildShape } from '../../src/body/build';
import { regionMetrics, type RegionMetrics, type RegionQuality } from '../../src/body/surface-metrics';

export interface Quality extends RegionMetrics { defects: number; ripples: number; topRms: number; topMax: number; beltMax: number; meanRms: number; worstRms: number }

export function surfaceQuality(design: CarDesign): Quality {
  const sb = buildShape(design, 2);
  const rep = blueprintDefects(design, sb);
  const fid = design.body.blueprint?.enabled ? blueprintFidelity(design).filter((x) => Number.isFinite(x.rms)) : [];
  const top = fid.find((x) => x.id === 'top'), belt = fid.find((x) => x.id === 'belt');
  return { ...regionMetrics(sb.grid), defects: rep.defects.filter((d) => d.kind !== 'ripple').length, ripples: rep.defects.filter((d) => d.kind === 'ripple').length,
    topRms: top?.rms ?? 0, topMax: top?.max ?? 0, beltMax: belt?.max ?? 0, meanRms: fid.length ? fid.reduce((a, x) => a + x.rms, 0) / fid.length : 0, worstRms: Math.max(0, ...fid.map((x) => x.rms)) };
}

export function qualityRow(name: string, q: Quality): string {
  const r = (x: RegionQuality) => `${x.p95Jump.toFixed(1)}/${x.maxJump.toFixed(1)}/${x.p95DH.toFixed(0)}/${x.dents}`;
  return `${name.padEnd(12)} hood ${r(q.hood).padEnd(16)} roof ${r(q.roof).padEnd(16)} nose ${r(q.nose).padEnd(16)} tail ${r(q.tail).padEnd(16)} defects ${q.defects}+${q.ripples}rip  top ${q.topRms.toFixed(1)}/${q.topMax.toFixed(1)} beltMax ${q.beltMax.toFixed(1)} fid mean ${q.meanRms.toFixed(1)} worst ${q.worstRms.toFixed(1)}`;
}
