/** Live feasibility readout for the Engine tab: everything impossible or doubtful about the current engine, red or amber. */
import type { EngineSpec } from '../core/contracts';
import type { ParamValue } from '../core/params';
import { resolveCfg } from './config';

export interface FeasibilityItem {
  level: 'bad' | 'warn';
  /** Short headline. */
  label: string;
  detail?: string;
  /** What to change. */
  fix?: string;
  /** Engine-tab section that holds the controls (see EngineTab SECTIONS). */
  section?: string;
}

const mm = (m: number) => `${(m * 1000).toFixed(1)} mm`;

/** Mean piston speed (m/s) at an engine speed. */
export const pistonSpeed = (stroke: number, rpm: number) => (2 * stroke * rpm) / 60;

export function engineFeasibility(spec: EngineSpec, values: Record<string, ParamValue>): FeasibilityItem[] {
  const out: FeasibilityItem[] = [];
  const seen = new Set<string>();
  const add = (i: FeasibilityItem) => { if (!seen.has(i.label)) { seen.add(i.label); out.push(i); } };
  if (spec.electric) {
    for (const w of spec.warnings) add({ level: 'warn', label: w, section: 'motor' });
    return out;
  }
  let cfg: ReturnType<typeof resolveCfg> | undefined;
  try { cfg = resolveCfg(values); } catch { /* spec warnings below still apply */ }
  const f = spec.failure;
  if (f) {
    for (const x of f.findings) {
      if (x.status === 'ok') continue;
      const at = x.failureRPM !== undefined ? ` from ${Math.round(x.failureRPM)} rpm` : '';
      const section = ({ valveFloat: 'top', geometry: 'top', detonation: 'fuel', leanMelt: 'fuel', turboOverspeed: 'induction', turboSpool: 'induction', beltSlip: 'induction', overheating: 'tune', oilStarvation: 'tune', headGasket: 'size', rodPiston: 'size', crankTorsion: 'size', bearing: 'size' } as Record<string, string>)[x.mode];
      add({ level: x.status === 'marginal' ? 'warn' : 'bad', label: x.status === 'marginal' ? `${x.label}: marginal` : x.status === 'impossible' ? `${x.label}: impossible` : `${x.label}${at}`, detail: x.status === 'marginal' ? 'Less than 15% reserve at full load.' : undefined, fix: x.fix, section });
    }
    if (f.mechanicalRPM < spec.redlineRPM - 1) add({ level: 'bad', label: `Redline ${Math.round(spec.redlineRPM)} rpm is above what the crank, rods and valvetrain survive (${Math.round(f.mechanicalRPM)} rpm)`, fix: 'Lower the redline, shorten the stroke, or fit forged/billet internals and stiffer springs.', section: 'tune' });
  }
  if (cfg && cfg.layout !== 'rotary') {
    const vp = pistonSpeed(cfg.stroke, spec.redlineRPM);
    if (vp > 25) add({ level: 'bad', label: `Piston speed ${vp.toFixed(1)} m/s at redline`, detail: 'Above 25 m/s is the limit of Formula 1 era race engines.', fix: 'Shorten the stroke or lower the redline.', section: 'size' });
    else if (vp > 21) add({ level: 'warn', label: `Piston speed ${vp.toFixed(1)} m/s at redline`, detail: 'Road engines stay under about 20 m/s; this needs race-grade internals.', fix: 'Shorten the stroke or lower the redline.', section: 'size' });
    const bs = cfg.bore / cfg.stroke;
    if (bs < 0.6 || bs > 1.6) add({ level: 'bad', label: `Bore/stroke ratio ${bs.toFixed(2)} is extreme`, detail: `Bore ${mm(cfg.bore)}, stroke ${mm(cfg.stroke)}: the combustion chamber cannot burn well.`, fix: 'Keep bore/stroke between about 0.75 and 1.3.', section: 'size' });
    else if (bs < 0.72 || bs > 1.38) add({ level: 'warn', label: `Bore/stroke ratio ${bs.toFixed(2)} is unusual`, detail: bs < 1 ? 'Very long stroke: high piston speed and a heavy crank.' : 'Very oversquare: poor chamber shape and a huge, heavy bore.', section: 'size' });
    const boostBar = Math.max(spec.turbo?.maxBoostBar ?? 0, spec.supercharger?.maxBoostBar ?? 0);
    const gas = !cfg.fuel.diesel && !['e85', 'methanol'].includes(String(values['fuel.type']));
    if (boostBar > 0.2 && gas) {
      const dyn = cfg.cr * (1 + boostBar);
      const high = ['gas100', 'race110'].includes(String(values['fuel.type']));
      const warnAt = high ? 24 : 21, badAt = high ? 30 : 26;
      if (dyn > badAt) add({ level: 'bad', label: `Detonation risk: ${cfg.cr.toFixed(1)}:1 compression with ${boostBar.toFixed(2)} bar boost`, detail: `Effective ${dyn.toFixed(0)}:1 is far beyond what pump fuel tolerates.`, fix: 'Lower compression or boost, use higher-octane fuel, E85 or water-methanol, and an intercooler.', section: 'fuel' });
      else if (dyn > warnAt) add({ level: 'warn', label: `Detonation margin is thin: ${cfg.cr.toFixed(1)}:1 compression with ${boostBar.toFixed(2)} bar boost`, fix: 'Lower compression or boost, or add octane, an intercooler or water-methanol.', section: 'fuel' });
    }
  }
  const t = spec.turbo;
  if (t && t.boostCurve.length) {
    const target = 0.9 * t.maxBoostBar;
    const rpmFull = t.boostCurve.find(([, b]) => b >= target)?.[0];
    const used = spec.redlineRPM - spec.idleRPM;
    const late = rpmFull === undefined ? 1 : (rpmFull - spec.idleRPM) / Math.max(1, used);
    if (t.maxBoostBar > 0.1 && (late > 0.8 || t.spoolFactor < 0.15)) add({ level: 'bad', label: 'Turbo is far too big: it barely spools in the rev range', detail: rpmFull === undefined ? 'Never reaches 90% of target boost.' : `90% boost only at ${Math.round(rpmFull)} rpm.`, fix: 'Smaller compressor or turbine A/R, ball bearing, or a twin-scroll / twin-turbo setup.', section: 'induction' });
    else if (t.maxBoostBar > 0.1 && (late > 0.55 || t.spoolFactor < 0.35)) add({ level: 'warn', label: 'Turbo lag: boost arrives late', detail: rpmFull === undefined ? undefined : `90% boost at ${Math.round(rpmFull)} rpm.`, fix: 'Smaller turbo, smaller A/R, ball bearing or electric assist.', section: 'induction' });
  }
  for (const w of [...spec.warnings, ...(spec.nvh?.warnings ?? [])]) add({ level: 'warn', label: w });
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'bad' ? -1 : 1));
}
