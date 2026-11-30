/**
 * Clean pass of the Blueprint fit. Product rule: the fit yields a clean BASE body (no dents, creases, folds, self-
 * intersections); traced detail never outranks that. After the fit, the defect checker (unchanged thresholds) is run on the
 * built surface; wherever it reports a defect, the offsets of the cage nodes around it are relaxed toward the average of their
 * neighbours (a locally stronger fairness), and the check is repeated. What was relaxed is reported as a fit warning.
 */
import type { CarDesign } from '../core/design';
import { blueprintDefects, type SurfaceDefect } from './blueprint-defects';
import { KH, NS, RING, ROW, ringIndex, type Cage } from './cage';
import { easeRowsOverArches } from './blueprint-features';
import { bandFalloff, constrainOffsets } from './blueprint-regularize';

const MAX_ROUNDS = 8;
export interface CleanReport { rounds: number; remaining: number; warnings: string[] }

/**
 * The nose and tail end stations are traced from only a plan outline and one front / rear section, so their offsets fight each
 * other and the end faces crumple. Relax them towards their neighbours (rows along the ring and stations along the car), more
 * strongly towards the tips: a plain end face beats a traced one that wrinkles.
 */
export function fairEnds(offsets: number[], reach = 15, passes = 24): void {
  const w = (s: number) => (s < reach ? 1 - (s / reach) ** 2 : s > NS - 1 - reach ? 1 - ((NS - 1 - s) / reach) ** 2 : 0);
  for (let pass = 0; pass < passes; pass++) {
    const prev = offsets.slice();
    for (let s = 1; s < NS - 1; s++) {
      const a = w(s);
      if (a <= 0) continue;
      for (let k = 1; k < KH - 1; k++) {
        const i = (s * KH + k) * 3;
        for (let c = 0; c < 3; c++) {
          // mostly along the car (waves between stations), a little round the section
          const along = (prev[i - KH * 3 + c] + prev[i + KH * 3 + c]) / 2, round = (prev[i - 3 + c] + prev[i + 3 + c]) / 2;
          offsets[i + c] = Math.round((prev[i + c] + (along - prev[i + c]) * 0.7 * a + (round - prev[i + c]) * 0.25 * a) * 1e5) / 1e5;
        }
      }
    }
  }
}

export function cleanPass(design: CarDesign, cage: Cage, offsets: number[], strength: number, guardClosing = false): CleanReport {
  const bp = design.body.blueprint!;
  const withFit = () => ({ ...design, body: { ...design.body, blueprint: { ...bp, enabled: true, fit: { offsets, strength } } } });
  const withFit2 = (o: number[]) => ({ ...design, body: { ...design.body, blueprint: { ...bp, enabled: true, fit: { offsets: o, strength } } } });
  const moved = new Map<string, { mm: number; area: string }>();
  const original = offsets.slice();
  let eased = false, rippleFixed = 0;
  const at = (s: number, k: number, c: number) => cage.pos[(s * RING + ringIndex(k, 1)) * 3 + c] + offsets[(s * KH + k) * 3 + c] * strength;

  let remaining = 0, rounds = 0, best = Infinity, bestOffsets = offsets.slice(), stale = 0;
  for (; rounds < MAX_ROUNDS; rounds++) {
    const report = blueprintDefects(withFit());
    report.defects = report.defects.filter((d) => d.kind !== 'ripple'); // waviness is faired afterwards, without risking the dent/fold clean-up
    remaining = report.defects.length;
    // keep the cleanest state seen; give up when two rounds in a row bring no improvement (the drawing asks for the defect)
    if (remaining < best) { best = remaining; bestOffsets = offsets.slice(); stale = 0; } else if (++stale >= 2) break;
    if (!remaining) break;
    // A defect on the arch flank: let the character / rocker rows yield over the arch first (the lip stays on the drawing)
    if (!eased && report.defects.some((d) => /arch/.test(d.area))) {
      eased = true; easeRowsOverArches(cage, offsets, strength); constrainOffsets(cage, offsets, strength, false);
      stale = 0; continue;
    }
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
  if (rounds === MAX_ROUNDS) remaining = blueprintDefects(withFit()).defects.filter((d) => d.kind !== 'ripple').length;
  if (best < remaining) { offsets.splice(0, offsets.length, ...bestOffsets); remaining = best; }
  constrainOffsets(cage, offsets, strength);
  // Last resort for a defect the neighbour-averaging could not remove (the drawing itself asks for it, e.g. two lines that
  // disagree): let the fit give way towards the plain body around it. The sliders body is clean, so blending the offsets down
  // there trades fidelity for a smooth surface, as the product rule asks.
  if (remaining) {
    const bad = (o: number[]) => blueprintDefects({ ...design, body: { ...design.body, blueprint: { ...bp, enabled: true, fit: { offsets: o, strength } } } }).defects.filter((d) => d.kind !== 'ripple');
    // a defect that survived the local relaxing is usually a crumpled nose / tail: fair the end stations first, keep it if it helps
    const faired = offsets.slice(); fairEnds(faired); constrainOffsets(cage, faired, strength, false);
    if (bad(faired).length < bad(offsets).length) offsets.splice(0, offsets.length, ...faired);
    let cur = bad(offsets), keep = offsets.slice();
    for (let round = 0; round < 6 && cur.length; round++) {
      const trial = keep.slice(), gain = Math.min(0.95, 0.5 + 0.1 * round);
      for (const d of cur) {
        let nb = Infinity, bs = 0, bk = 0;
        for (let s = 3; s < NS - 3; s++) for (let k = ROW.floorEdge; k < KH - 1; k++) {
          const e = Math.hypot(Math.abs(d.position[0]) - at(s, k, 0), d.position[1] - at(s, k, 1), d.position[2] - at(s, k, 2));
          if (e < nb) { nb = e; bs = s; bk = k; }
        }
        const ws = 4 + 3 * round, wk = 3 + 2 * round;
        for (let s = Math.max(3, bs - ws); s <= Math.min(NS - 4, bs + ws); s++) for (let k = Math.max(1, bk - wk); k <= Math.min(KH - 2, bk + wk); k++) {
          const w = gain * bandFalloff((s - bs) / (ws + 0.5)) * bandFalloff((k - bk) / (wk + 0.5));
          if (w <= 0) continue;
          const i = (s * KH + k) * 3;
          for (const c of [0, 1, 2]) trial[i + c] -= trial[i + c] * w;
          moved.set(`${bs}:${bk}`, { mm: moved.get(`${bs}:${bk}`)?.mm ?? 0, area: d.area });
        }
      }
      for (let i = 0; i < trial.length; i++) trial[i] = Math.round(trial[i] * 1e5) / 1e5;
      constrainOffsets(cage, trial, strength, false);
      const next = bad(trial);
      if (next.length <= cur.length) { keep = trial; cur = next; }
      if (!next.length) break;
    }
    // still not clean: ease the whole fit towards the plain body until it is
    for (const f of cur.length ? [0.75, 0.5, 0.3, 0.15, 0] : []) {
      const trial = keep.map((x) => Math.round(x * f * 1e5) / 1e5);
      const next = bad(trial);
      if (next.length < cur.length || !next.length) { keep = trial; cur = next; for (const k of moved.keys()) moved.set(k, { ...moved.get(k)!, mm: Math.max(moved.get(k)!.mm, (1 - f) * 100) }); }
      if (!next.length) break;
    }
    if (cur.length < remaining) { offsets.splice(0, offsets.length, ...keep); remaining = cur.length; constrainOffsets(cage, offsets, strength); }
    for (const [key, m] of moved) {
      const [bs, bk] = key.split(':').map(Number);
      for (let s = Math.max(3, bs - 8); s <= Math.min(NS - 4, bs + 8); s++) for (let k = Math.max(1, bk - 3); k <= Math.min(KH - 2, bk + 3); k++)
        for (const c of [0, 1, 2]) { const i = (s * KH + k) * 3 + c; m.mm = Math.max(m.mm, Math.abs(offsets[i] - original[i]) * 1000); }
    }
  }
  // Ripple fairing: relax the offsets along the direction a wave oscillates in, over a window of several waves, as long as
  // that does not add a dent / crease / fold and reduces the waviness. Smoothness beats fidelity to the drawn curves.
  const wavy = (ds: SurfaceDefect[]) => ds.filter((d) => d.kind === 'ripple');
  const cost = (ds: SurfaceDefect[]) => (ds.length - wavy(ds).length) * 1000 + wavy(ds).reduce((a, d) => a + d.magnitude, 0);
  let state = blueprintDefects(withFit()).defects, ripples0 = wavy(state).length, gain = 0.6;
  for (let pass = 0; pass < 8 && wavy(state).length && gain > 0.1; pass++) {
    const trial = offsets.slice();
    for (const d of wavy(state)) {
      let nb = Infinity, bs = 0, bk = 0;
      for (let s = 3; s < NS - 3; s++) for (let k = ROW.floorEdge; k < KH - 1; k++) {
        const e = Math.hypot(Math.abs(d.position[0]) - at(s, k, 0), d.position[1] - at(s, k, 1), d.position[2] - at(s, k, 2));
        if (e < nb) { nb = e; bs = s; bk = k; }
      }
      // narrow across the wave's crest line, long along it: a pinched station is flattened without dragging the door cuts
      const ws = d.dir === 'station' ? 2 : 4, wk = d.dir === 'station' ? 3 : 2;
      for (let s = Math.max(3, bs - ws); s <= Math.min(NS - 4, bs + ws); s++) for (let k = Math.max(1, bk - wk); k <= Math.min(KH - 2, bk + wk); k++) {
        const w = gain * bandFalloff((s - bs) / (ws + 0.5)) * bandFalloff((k - bk) / (wk + 0.5));
        if (w <= 0 || (cage.sharpV[s * RING + k] >= 0.5 && !(cage.sharpV[bs * RING + bk] >= 0.5))) continue;
        const i = (s * KH + k) * 3;
        for (const c of [0, 1, 2]) {
          const avg = d.dir === 'row' ? (offsets[i - 3 + c] + offsets[i + 3 + c]) / 2 : (offsets[i - KH * 3 + c] + offsets[i + KH * 3 + c]) / 2;
          trial[i + c] += (avg - offsets[i + c]) * w;
        }
        moved.set(`${bs}:${bk}`, { mm: moved.get(`${bs}:${bk}`)?.mm ?? 0, area: d.area });
      }
    }
    for (let i = 0; i < trial.length; i++) trial[i] = Math.round(trial[i] * 1e5) / 1e5;
    constrainOffsets(cage, trial, strength, false);
    const next = blueprintDefects({ ...design, body: { ...design.body, blueprint: { ...bp, enabled: true, fit: { offsets: trial, strength } } } }).defects;
    if (cost(next) < cost(state) - 0.05) { offsets.splice(0, offsets.length, ...trial); state = next; } else gain *= 0.5;
  }
  if (ripples0 && wavy(state).length < ripples0) rippleFixed = ripples0 - wavy(state).length;
  // the closing hard-limit pass may move nodes after the last check: keep it only if it does not bring a dent / crease back
  const solid = (ds: SurfaceDefect[]) => ds.length - wavy(ds).length;
  const settled = offsets.slice();
  constrainOffsets(cage, offsets, strength);
  if (guardClosing) {
    const closing = blueprintDefects(withFit()).defects;
    if (solid(closing) > solid(state)) offsets.splice(0, offsets.length, ...settled); else state = closing;
  }
  // A single pinched station (one node far from the average of its neighbours along the car) reads as a ripple: even it out.
  if (guardClosing && wavy(state).length) for (let pass = 0; pass < 3 && wavy(state).length; pass++) {
    const trial = offsets.slice();
    for (let st = 14; st <= 27; st++) for (let k = ROW.floorEdge; k <= ROW.belt; k++) {
      if (cage.sharpV[st * RING + k] >= 0.5) continue;
      const i = (st * KH + k) * 3, avg = [0, 1, 2].map((c) => (offsets[i - KH * 3 + c] + offsets[i + KH * 3 + c]) / 2);
      if (Math.hypot(...[0, 1, 2].map((c) => offsets[i + c] - avg[c])) < 0.02) continue;
      for (let c = 0; c < 3; c++) trial[i + c] = Math.round((avg[c] + (offsets[i + c] - avg[c]) * 0.2) * 1e5) / 1e5;
    }
    const next = blueprintDefects(withFit2(trial)).defects;
    if (cost(next) < cost(state) - 0.05) { offsets.splice(0, offsets.length, ...trial); state = next; } else break;
  }
  remaining += wavy(state).length;
  const areas = new Map<string, number>();
  for (const m of moved.values()) areas.set(m.area, Math.max(areas.get(m.area) ?? 0, m.mm));
  const warnings = [...areas].map(([area, mm]) => `Kept clean: the fit around the ${area} was smoothed ${mm < 15 ? 'slightly' : mm < 60 ? `(by up to ${Math.round(mm / 10)} cm)` : 'strongly, so the body there is plainer than your lines'} to avoid a dent, crease or fold.`);
  if (rippleFixed) warnings.push(`Kept clean: ${rippleFixed} wavy patch${rippleFixed === 1 ? '' : 'es'} on the body side were faired out (the fit was relaxed there).`);
  if (eased) warnings.push('Kept clean: the character line was blended into a wheel arch (it sat within centimetres of the lip).');
  if (remaining) warnings.push(`${remaining} surface defect${remaining === 1 ? '' : 's'} could not be removed automatically; see the defect report.`);
  return { rounds, remaining, warnings };
}
