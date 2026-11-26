/**
 * Clean pass of the Blueprint fit. Product rule: the fit yields a clean BASE body (no dents, creases, folds, self-
 * intersections); traced detail never outranks that. After the fit, the defect checker (unchanged thresholds) is run on the
 * built surface; wherever it reports a defect, the offsets of the cage nodes around it are relaxed toward the average of their
 * neighbours (a locally stronger fairness), and the check is repeated. What was relaxed is reported as a fit warning.
 */
import type { CarDesign } from '../core/design';
import { blueprintDefects } from './blueprint-defects';
import { KH, NS, RING, ROW, ringIndex, type Cage } from './cage';
import { easeRowsOverArches } from './blueprint-features';
import { bandFalloff, constrainOffsets } from './blueprint-regularize';

const MAX_ROUNDS = 8;
export interface CleanReport { rounds: number; remaining: number; warnings: string[] }

export function cleanPass(design: CarDesign, cage: Cage, offsets: number[], strength: number): CleanReport {
  const bp = design.body.blueprint!;
  const withFit = () => ({ ...design, body: { ...design.body, blueprint: { ...bp, enabled: true, fit: { offsets, strength } } } });
  const moved = new Map<string, { mm: number; area: string }>();
  const original = offsets.slice();
  let eased = false;
  let remaining = 0, rounds = 0, best = Infinity, bestOffsets = offsets.slice(), stale = 0;
  for (; rounds < MAX_ROUNDS; rounds++) {
    const report = blueprintDefects(withFit());
    remaining = report.defects.length;
    // keep the cleanest state seen; give up when two rounds in a row bring no improvement (the drawing asks for the defect)
    if (remaining < best) { best = remaining; bestOffsets = offsets.slice(); stale = 0; } else if (++stale >= 2) break;
    if (!remaining) break;
    // A defect on the arch flank: let the character / rocker rows yield over the arch first (the lip stays on the drawing)
    if (!eased && report.defects.some((d) => /arch/.test(d.area))) {
      eased = true; easeRowsOverArches(cage, offsets, strength); constrainOffsets(cage, offsets, strength, false);
      stale = 0; continue;
    }
    const at = (s: number, k: number, c: number) => cage.pos[(s * RING + ringIndex(k, 1)) * 3 + c] + offsets[(s * KH + k) * 3 + c] * strength;
    const smoothed = offsets.slice();
    for (const d of report.defects) {
      // nearest cage node to the defect on its side of the car (mirrored: use |x|)
      let best = Infinity, bs = 0, bk = 0;
      for (let s = 3; s < NS - 3; s++) for (let k = ROW.floorEdge; k < KH - 1; k++) {
        const e = Math.hypot(Math.abs(d.position[0]) - at(s, k, 0), d.position[1] - at(s, k, 1), d.position[2] - at(s, k, 2));
        if (e < best) { best = e; bs = s; bk = k; }
      }
      const gain = Math.min(0.9, 0.3 + 0.1 * rounds); // each round relaxes harder
      for (let s = Math.max(3, bs - 3); s <= Math.min(NS - 4, bs + 3); s++) for (let k = Math.max(1, bk - 2); k <= Math.min(KH - 2, bk + 2); k++) {
        const w = gain * bandFalloff((s - bs) / 3.5) * bandFalloff((k - bk) / 2.5);
        // character rows (shoulder, belt) are intentional creases of the base body: not smoothed away unless the defect sits on one
        if (w <= 0 || (cage.sharpV[s * RING + k] >= 0.5 && !(cage.sharpV[bs * RING + bk] >= 0.5))) continue;
        const i = (s * KH + k) * 3;
        for (const c of [0, 1, 2]) {
          const avg = (offsets[i - KH * 3 + c] + offsets[i + KH * 3 + c] + offsets[i - 3 + c] + offsets[i + 3 + c]) / 4;
          smoothed[i + c] += (avg - offsets[i + c]) * w;
        }
        const key = `${bs}:${bk}`;
        moved.set(key, { mm: moved.get(key)?.mm ?? 0, area: d.area });
      }
    }
    for (let i = 0; i < offsets.length; i++) offsets[i] = Math.round(smoothed[i] * 1e5) / 1e5;
    constrainOffsets(cage, offsets, strength, false);
    // How far the fit moved around each defect (largest change of any node in its window, any axis)
    for (const [key, m] of moved) {
      const [bs, bk] = key.split(':').map(Number);
      for (let s = Math.max(3, bs - 3); s <= Math.min(NS - 4, bs + 3); s++) for (let k = Math.max(1, bk - 3); k <= Math.min(KH - 2, bk + 3); k++)
        for (const c of [0, 1, 2]) { const i = (s * KH + k) * 3 + c; m.mm = Math.max(m.mm, Math.abs(offsets[i] - original[i]) * 1000); }
    }
  }
  if (rounds === MAX_ROUNDS) remaining = blueprintDefects(withFit()).defects.length;
  if (best < remaining) { offsets.splice(0, offsets.length, ...bestOffsets); remaining = best; }
  constrainOffsets(cage, offsets, strength);
  const areas = new Map<string, number>();
  for (const m of moved.values()) areas.set(m.area, Math.max(areas.get(m.area) ?? 0, m.mm));
  const warnings = [...areas].map(([area, mm]) => `Kept clean: the fit around the ${area} was smoothed (up to ${mm.toFixed(0)} mm off the drawn curves) to avoid a dent, crease or fold.`);
  if (eased) warnings.push('Kept clean: the character line was blended into a wheel arch (it sat within centimetres of the lip).');
  if (remaining) warnings.push(`${remaining} surface defect${remaining === 1 ? '' : 's'} could not be removed automatically; see the defect report.`);
  return { rounds, remaining, warnings };
}
