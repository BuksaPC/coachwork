import { useEffect, useState } from 'preact/hooks';
import type { EngineFailureAnalysis, EngineFailureFinding } from '../../core/contracts';
import type { Values } from '../../core/design';
import { destructionSweep } from '../../engine/destruction';
import './engine-failure.css';

const LABEL = { ok: 'OK', marginal: 'Marginal — works, but wears', willFail: 'Will fail', impossible: 'Impossible — cannot run this setup' };
export const failureLocation = (f: EngineFailureFinding) => f.failureRPM === undefined ? '' :
  `at ${f.failureRPM} rpm / ${(f.boostBar ?? 0).toFixed(2)} bar / ${Math.round((f.throttle ?? 1) * 100)}% throttle`;

export function EngineFailure({ analysis, values }: { analysis: EngineFailureAnalysis; values: Values }) {
  const [pull, setPull] = useState<EngineFailureAnalysis | null>(null);
  useEffect(() => setPull(null), [values]);
  const urgent = analysis.findings.filter(f => f.status === 'willFail' || f.status === 'impossible');
  const wear = analysis.findings.filter(f => f.status === 'marginal');
  const groups = [{ title: 'Fix before running', findings: urgent }, { title: 'Wear / near a limit', findings: wear }];
  return <section class={`engine-failure ${analysis.status}`} aria-label="Engine failure analysis" data-testid="engine-failure">
    <div role="status" class="failure-banner"><strong>{LABEL[analysis.status]}</strong>
      {analysis.firstFailure && <span>{analysis.firstFailure.label} {failureLocation(analysis.firstFailure)}</span>}
      {analysis.status === 'ok' && <span>No destructive limits reached through the configured redline.</span>}
    </div>
    {groups.map(({ title, findings }) => findings.length > 0 && <div key={title}><h3 class="sub">{title} ({findings.length})</h3>
      <ul>{findings.map(f => <li key={f.mode}><strong>{f.label}</strong> {failureLocation(f)} — {f.fix}</li>)}</ul></div>)}
    <button class="btn small" onClick={() => setPull(destructionSweep(values) ?? null)} data-testid="dyno-destruction">Dyno to destruction</button>
    {pull && <div class="destruction-result" role="status" data-testid="destruction-result">
      <strong>{pull.firstFailure ? `First: ${pull.firstFailure.label} ${failureLocation(pull.firstFailure)}` : 'No failure reached in this test envelope.'}</strong>
      <p>Virtual full-throttle ramp: bypasses the original limiter up to 125% redline (20,000 rpm maximum), raises boost target by up to 1 bar, and retains boost-cut protection. No design changes; no elapsed failure time is predicted.</p>
    </div>}
    <details><summary>All failure margins and test assumptions</summary>
      <p>Positive reserve is usable headroom; 0% or below crosses the failure envelope. Worst reserve below redline:</p>
      <ul>{analysis.findings.map(f => <li key={f.mode}>{f.label}: <strong>{Math.round(f.margin * 100)}%</strong> — {LABEL[f.status]}</li>)}</ul>
      {analysis.assumptions.map(a => <p key={a}>{a}</p>)}
    </details>
  </section>;
}
