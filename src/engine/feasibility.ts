/** Live feasibility readout for the Engine tab: everything impossible or doubtful about the current engine, red or amber. */
import type { EngineSpec } from '../core/contracts';
import type { ParamValue } from '../core/params';
import { resolveCfg } from './config';
import { MARGINAL_RESERVE } from './failure';
import { SP_CRANK, SP_PISTON, SP_ROD } from './limits';
import { orList, ref } from './fixes';
import { PACK_CURRENT_BAD_A, PACK_CURRENT_WARN_A } from './electric';

export interface FeasibilityItem {
  level: 'bad' | 'warn';
  /** Short headline. */
  label: string;
  detail?: string;
  /** What to change. */
  fix?: string;
  /** Stable identity of the problem (failure mode, or redline / pistonSpeed / boreStroke / detonationRisk / turboLag / packCurrent) used to offer and verify fixes. */
  key?: string;
  /** Engine-tab section that holds the controls (see EngineTab SECTIONS). */
  section?: string;
}

const mm = (m: number) => `${(m * 1000).toFixed(1)} mm`;

/** Mean piston speed (m/s) at an engine speed. */
export const pistonSpeed = (stroke: number, rpm: number) => (2 * stroke * rpm) / 60;

type Cfg = ReturnType<typeof resolveCfg>;
const redlineFix = (c?: Cfg): string => {
  if (c?.layout === 'rotary') return `Lower ${ref('misc.redline')}.`;
  const up = [...(c && c.pistons !== 'forged' ? [ref('bottom.pistons', 'forged')] : []), ...(c && c.rods === 'cast' ? [ref('bottom.rods', 'forged')] : []), ...(c && c.crank === 'cast' ? [ref('bottom.crank', 'forged')] : []),
    ...(c && c.valvetrain !== 'pneumatic' && c.valvetrain !== 'desmo' && c.springs !== 'race' ? [ref('top.springs', c.springs === 'stiff' ? 'race' : 'stiff')] : [])];
  return `Lower ${ref('misc.redline')}, shorten ${ref('bottom.stroke')}${up.length ? `, or fit ${orList(up)}` : ''}.`;
};
const pistonSpeedFix = (c: Cfg): string => `Shorten ${ref('bottom.stroke')}, lower ${ref('misc.redline')}${c.pistons !== 'forged' ? ` or fit ${ref('bottom.pistons', 'forged')}` : ''}.`;

export function engineFeasibility(spec: EngineSpec, values: Record<string, ParamValue>): FeasibilityItem[] {
  const out: FeasibilityItem[] = [];
  const seen = new Set<string>();
  const add = (i: FeasibilityItem) => { if (!seen.has(i.label)) { seen.add(i.label); out.push(i); } };
  const packCurrent = (amps: number | undefined, section: string) => {
    if (!amps || amps <= PACK_CURRENT_WARN_A) return;
    const bad = amps > PACK_CURRENT_BAD_A;
    add({ level: bad ? 'bad' : 'warn', label: `Pack current ${Math.round(amps)} A at full power`, detail: bad ? 'Beyond what one pack, inverter and cabling can carry.' : 'High-current packs need heavy busbars and inverters.', fix: spec.electric ? `Raise ${ref('electric.voltage')} or lower ${ref('electric.power')}.` : `Raise ${ref('hybrid.voltage')} or lower ${ref('hybrid.power')}.`, section, key: 'packCurrent' });
  };
  if (spec.electric) {
    for (const w of spec.warnings) add({ level: 'warn', label: w, section: 'motor' });
    packCurrent(spec.electric.peakCurrentA, 'battery');
    return out;
  }
  packCurrent(spec.hybrid?.peakCurrentA, 'hybrid');
  let cfg: ReturnType<typeof resolveCfg> | undefined;
  try { cfg = resolveCfg(values); } catch { /* spec warnings below still apply */ }
  const f = spec.failure;
  if (f) {
    for (const x of f.findings) {
      if (x.status === 'ok') continue;
      const at = x.failureRPM !== undefined ? ` from ${Math.round(x.failureRPM)} rpm` : '';
      const section = ({ valveFloat: 'top', geometry: 'top', detonation: 'fuel', leanMelt: 'fuel', turboOverspeed: 'induction', turboSpool: 'induction', beltSlip: 'induction', overheating: 'tune', oilStarvation: 'tune', headGasket: 'size', rodPiston: 'size', crankTorsion: 'size', bearing: 'size' } as Record<string, string>)[x.mode];
      add({ level: x.status === 'marginal' ? 'warn' : 'bad', label: x.status === 'marginal' ? `${x.label}: marginal` : x.status === 'impossible' ? `${x.label}: impossible` : `${x.label}${at}`, detail: x.status === 'marginal' ? `Less than ${Math.round(MARGINAL_RESERVE * 100)}% reserve at full load.` : undefined, fix: x.fix, section, key: x.mode });
    }
    if (f.mechanicalRPM < spec.redlineRPM - 1) add({ level: 'bad', label: `Redline ${Math.round(spec.redlineRPM)} rpm is above what the crank, rods and valvetrain survive (${Math.round(f.mechanicalRPM)} rpm)`, fix: redlineFix(cfg), section: 'tune', key: 'redline' });
  }
  if (cfg && cfg.layout !== 'rotary') {
    const vp = pistonSpeed(cfg.stroke, spec.redlineRPM);
    // Mean piston speed ratings of the weakest of crank, rods and pistons (same table as the rev-limit model): ~20-21 m/s cast, ~24-26 forged/billet.
    const rating = Math.min(SP_CRANK[cfg.crank] ?? 20.5, SP_ROD[cfg.rods] ?? 20.5, SP_PISTON[cfg.pistons] ?? 20.5);
    if (vp > 25) add({ level: 'bad', label: `Piston speed ${vp.toFixed(1)} m/s at redline`, detail: 'Above 25 m/s is the limit of Formula 1 era race engines.', fix: pistonSpeedFix(cfg), section: 'size', key: 'pistonSpeed' });
    else if (vp > rating * 1.02) add({ level: 'warn', label: `Piston speed ${vp.toFixed(1)} m/s at redline`, detail: `The weakest of crank, rods and pistons is good for about ${rating.toFixed(0)} m/s (cast about 20, forged 24-26).`, fix: pistonSpeedFix(cfg), section: 'size', key: 'pistonSpeed' });
    const bs = cfg.bore / cfg.stroke;
    if (bs < 0.6 || bs > 1.6) add({ level: 'bad', label: `Bore/stroke ratio ${bs.toFixed(2)} is extreme`, detail: `Bore ${mm(cfg.bore)}, stroke ${mm(cfg.stroke)}: the combustion chamber cannot burn well.`, fix: `Change ${ref('bottom.bore')} or ${ref('bottom.stroke')} to keep ${ref('bottom.ratio')} between about 0.75 and 1.3.`, section: 'size', key: 'boreStroke' });
    else if (bs < 0.72 || bs > 1.38) add({ level: 'warn', label: `Bore/stroke ratio ${bs.toFixed(2)} is unusual`, detail: bs < 1 ? 'Very long stroke: high piston speed and a heavy crank.' : 'Very oversquare: poor chamber shape and a huge, heavy bore.', section: 'size' });
    const boostBar = Math.max(spec.turbo?.maxBoostBar ?? 0, spec.supercharger?.maxBoostBar ?? 0);
    const gas = !cfg.fuel.diesel && !['e85', 'methanol'].includes(String(values['fuel.type']));
    // The model's own knock result decides when it is available: no retard anywhere in the rev range means the charge is not knocking.
    const retard = spec.debug ? Math.max(0, ...spec.debug.filter((p) => p.rpm <= spec.redlineRPM).map((p) => p.sparkRetardDeg)) : undefined;
    if (boostBar > 0.2 && gas && !(retard !== undefined && retard < 1)) {
      const dyn = cfg.cr * (1 + boostBar);
      // Octane scales the tolerable effective compression: pump 95 RON 21:1 / 26:1, 100 RON and above 24:1 / 30:1, CNG-class 120 RON 27:1 / 34:1.
      const k = Math.min(1, Math.max(0, (cfg.fuel.ron - 95) / 5)), k2 = Math.min(1, Math.max(0, (cfg.fuel.ron - 100) / 20));
      const warnAt = 21 + 3 * k + 3 * k2, badAt = 26 + 4 * k + 4 * k2;
      const aids = [...(cfg.fuel.ron < 100 ? [ref('fuel.type', 'gas100')] : []), ...(cfg.fuel.ron < 105 && String(values['fuel.type']) !== 'e85' ? [ref('fuel.type', 'e85')] : []), ...(cfg.x.waterMeth ? [] : [`${ref('ind.waterMeth')}`]), ...(cfg.ic === 'none' ? [`an ${ref('ind.intercooler')}`] : [])];
      const fix = `Lower ${ref('bottom.compression')} or ${ref('ind.boost')}${aids.length ? `, or use ${orList(aids)}` : ''}.`;
      if (dyn > badAt) add({ level: 'bad', label: `Detonation risk: ${cfg.cr.toFixed(1)}:1 compression with ${boostBar.toFixed(2)} bar boost`, detail: `Effective ${dyn.toFixed(0)}:1 is far beyond what ${cfg.fuel.ron >= 100 ? 'this' : 'pump'} fuel tolerates.`, fix, section: 'fuel', key: 'detonationRisk' });
      else if (dyn > warnAt) add({ level: 'warn', label: `Detonation margin is thin: ${cfg.cr.toFixed(1)}:1 compression with ${boostBar.toFixed(2)} bar boost`, fix, section: 'fuel', key: 'detonationRisk' });
    }
  }
  const t = spec.turbo;
  if (t && t.boostCurve.length) {
    const target = 0.9 * t.maxBoostBar;
    const rpmFull = t.boostCurve.find(([, b]) => b >= target)?.[0];
    const used = spec.redlineRPM - spec.idleRPM;
    const late = rpmFull === undefined ? 1 : (rpmFull - spec.idleRPM) / Math.max(1, used);
    if (t.maxBoostBar > 0.1 && (late > 0.8 || t.spoolFactor < 0.15)) add({ level: 'bad', label: 'Turbo is far too big: it barely spools in the rev range', detail: rpmFull === undefined ? 'Never reaches 90% of target boost.' : `90% boost only at ${Math.round(rpmFull)} rpm.`, fix: `Fit a smaller ${ref('ind.turboSize')} or ${ref('ind.turboAR')}, ${ref('ind.bearing', 'ball')}, or a twin-scroll / twin-turbo ${ref('ind.aspiration')}.`, section: 'induction', key: 'turboLag' });
    else if (t.maxBoostBar > 0.1 && (late > 0.55 || t.spoolFactor < 0.35)) add({ level: 'warn', label: 'Turbo lag: boost arrives late', detail: rpmFull === undefined ? undefined : `90% boost at ${Math.round(rpmFull)} rpm.`, fix: `Fit a smaller ${ref('ind.turboSize')} or ${ref('ind.turboAR')}, ${ref('ind.bearing', 'ball')} or ${ref('ind.eAssist')}.`, section: 'induction', key: 'turboLag' });
  }
  for (const w of [...spec.warnings, ...(spec.nvh?.warnings ?? [])]) add({ level: 'warn', label: w });
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'bad' ? -1 : 1));
}
