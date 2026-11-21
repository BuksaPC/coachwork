import type { Values } from '../core/design';
import type { EngineFailureAnalysis } from '../core/contracts';
import { resolveCfg } from './config';
import { statics } from './model/state';
import { evaluate } from './model/point';
import { analyzeFailures } from './failure';

/** Virtual abuse ramp, not a changed tune or saved dyno. Same solver and capacity envelopes. */
export function destructionSweep(values: Values): EngineFailureAnalysis | undefined {
  if (values.type === 'electric') return undefined;
  const base = resolveCfg(values);
  const top = Math.min(20000, Math.ceil(base.redline * 1.25 / 250) * 250);
  const c = { ...base, redline: top };
  const s = statics(c);
  const points = [];
  for (let rpm = Math.ceil(s.idle / 250) * 250; rpm <= top; rpm += 250) {
    const progress = (rpm - s.idle) / Math.max(1, top - s.idle);
    const boost = base.boost + progress;
    const ramp = statics({ ...c, boost, x: { ...c.x, controller: true, lowBoost: 1, highBoost: 1 } });
    points.push(evaluate(ramp, rpm));
  }
  return analyzeFailures(s, points, values);
}
