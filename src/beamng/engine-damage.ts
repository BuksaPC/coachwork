/** Native damage inputs only. Runtime counters (overRevDamage, rodBearingDamage, etc.) are not JBeam settings. */
import type { EngineFailureMode, EngineSpec } from '../core/contracts';
import type { Props } from './jbeam';

export function engineDamageFields(spec: EngineSpec, baseline: Props): Props {
  const f = spec.failure;
  if (!f) return {};
  const fields: Props = {
    // BeamNG maxRPM is physical over-rev damage onset; ECU RPM is independent.
    maxRPM: Math.max(spec.idleRPM + 50, Math.round(f.status === 'ok' || f.status === 'marginal' ? Math.max(spec.maxRPM, f.mechanicalRPM) : f.mechanicalRPM)),
    revLimiterRPM: Math.round(spec.maxRPM)
  };
  const failed = (modes: EngineFailureMode[]) => f.findings.filter(x => modes.includes(x.mode) && x.margin <= 0);
  // Leave healthy budgets omitted exactly as before, so a game-version default change
  // cannot inadvertently make healthy exports weaker. Only destructive mechanical setups get this budget.
  if (failed(['valveFloat', 'rodPiston', 'crankTorsion']).length) fields.maxOverRevDamage = 1500;
  const heat = failed(['overheating', 'leanMelt', 'detonation', 'oilStarvation']);
  if (heat.length) {
    const overload = Math.max(...heat.map(x => -x.margin));
    const scale = Math.max(.15, 1 / (1 + overload));
    fields.cylinderWallTemperatureDamageThreshold = Math.min(Number(baseline.cylinderWallTemperatureDamageThreshold), Math.round(120 + 20 * scale));
    for (const key of ['headGasketDamageThreshold', 'pistonRingDamageThreshold', 'connectingRodDamageThreshold'])
      fields[key] = Math.max(10000, Math.round(Number(baseline[key]) * scale));
  }
  const gasket = failed(['headGasket']);
  if (gasket.length) fields.headGasketDamageThreshold = Math.min(Number(fields.headGasketDamageThreshold ?? baseline.headGasketDamageThreshold),
    Math.max(10000, Math.round(Number(baseline.headGasketDamageThreshold) / (1 - gasket[0].margin))));
  // PCP, knock and oil/bearing loads have no confirmed native per-mode inputs. Use the
  // real over-torque mechanism as a coarse load-triggered proxy, not a fictitious knock flag.
  const load = failed(['rodPiston', 'headGasket', 'detonation', 'leanMelt', 'oilStarvation', 'bearing', 'beltSlip']);
  if (load.length && f.status !== 'impossible') {
    const curve = f.undamagedTorqueCurve ?? spec.torqueCurve;
    const ratings = load.map(x => {
      const row = curve.find(([rpm]) => rpm >= (x.failureRPM ?? spec.redlineRPM));
      return Math.max(1, (row?.[1] ?? spec.peakTorque.nm) * .9);
    });
    fields.maxTorqueRating = Math.min(Number(baseline.maxTorqueRating), Math.round(Math.min(...ratings)));
    fields.maxOverTorqueDamage = Math.min(Number(baseline.maxOverTorqueDamage), 200);
  }
  return fields;
}

export function turboDamageTemperature(spec: EngineSpec): number {
  const finding = spec.failure?.findings.find(f => f.mode === 'turboOverspeed' && f.margin <= 0);
  return finding ? Math.max(650, Math.round(1400 / (1 - finding.margin * .35))) : 1400;
}
