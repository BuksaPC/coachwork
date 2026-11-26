/** Reproducible fresh-fit fidelity tables and preview images. Run with scripts/body-node.mjs. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { buildCar, normalizeDesign } from '../src/core/pipeline';
import { fitDesign } from '../src/ui/state/blueprint-ops';
import { blueprintFidelity } from '../src/body/blueprint-fidelity';
import { buildCage } from '../src/body/cage';
import { blueprintFairness } from '../src/body/blueprint-regularize';
import { renderPreview } from '../src/export/preview';

const out = process.argv[2] ?? 'artifacts/solver-after';
mkdirSync(out, { recursive: true });
const report: Record<string, unknown> = {};
for (const car of ['golf1', 'alfa159']) {
  const input = normalizeDesign(JSON.parse(readFileSync(`tests/fixtures/${car}-blueprint.json`, 'utf8')));
  const { design, result } = fitDesign(input);
  const rows = blueprintFidelity(design);
  report[car] = { result, curves: rows, fairness: blueprintFairness(buildCage(design.body.values, design.wheels), result!.fit.offsets) };
  writeFileSync(`${out}/${car}.coachwork.json`, JSON.stringify(design));
  const built = buildCar(design, { quality: 'preview' });
  for (const [name, view] of [['front', [0.9, -1, 0.4]], ['rear', [0.9, 1, 0.4]]] as const)
    writeFileSync(`${out}/${car}-${name}.png`, renderPreview(built, 1000, 563, [...view]));
  console.log(car, 'strength', result?.fit.strength, 'folds', result?.folds);
  console.table(rows.map(({ id, rms, max }) => ({ id, rms: rms.toFixed(2), max: max.toFixed(2) })));
}
writeFileSync(`${out}/fidelity.json`, JSON.stringify(report, null, 2));

if (process.argv[3]) {
  const before = JSON.parse(readFileSync(process.argv[3], 'utf8'));
  let md = '# Blueprint solver regression report\n\nFresh fits from the copied Golf Mk1 and Alfa 159 designs, including packaging, arches and panel-seam reprojection. Distances are measured on the built surface (mm); they measure trace fidelity, not accuracy of the source drawing.\n\n';
  for (const car of ['golf1', 'alfa159']) {
    const after = report[car] as { curves: { id: string; rms: number; max: number }[]; fairness: { rms: number; max: number } };
    md += `## ${car}\n\n| Curve | Before RMS | After RMS | Before max | After max |\n|---|---:|---:|---:|---:|\n`;
    for (const row of after.curves) {
      const old = before[car].curves.find((r: { id: string }) => r.id === row.id);
      md += `| ${row.id} | ${old.rms.toFixed(2)} | ${row.rms.toFixed(2)} | ${old.max.toFixed(2)} | ${row.max.toFixed(2)} |\n`;
    }
    const input = normalizeDesign(JSON.parse(readFileSync(`tests/fixtures/${car}-blueprint.json`, 'utf8')));
    Object.assign(input.body.values, before[car].result.values);
    const oldFair = blueprintFairness(buildCage(input.body.values, input.wheels), before[car].result.fit.offsets);
    md += `\nSmooth-panel offset second differences (RMS / max, mm): ${(oldFair.rms * 1000).toFixed(1)} / ${(oldFair.max * 1000).toFixed(1)} -> ${(after.fairness.rms * 1000).toFixed(1)} / ${(after.fairness.max * 1000).toFixed(1)}.\n\n`;
    md += `![${car} front](${car}-front.png)\n![${car} rear](${car}-rear.png)\n\n`;
  }
  md += '## Limits\n\nThe derived sculpt-resolution correction is bounded to 50 mm, keeps topology/UVs unchanged and respects mirrored row order. It does not lower the profile below the constrained cage (packaging). Deliberate creases, wheel-well liners and cap boundaries are excluded from the 50 mm smooth-panel radius bound. Inconsistent traces and cap/arch spans can retain larger maximum errors; lower errors do not alone establish fairness. Existing fixture placement is not refitted. No new saved fields or UI parameters.\n';
  writeFileSync(`${out}/REPORT.md`, md);
}
