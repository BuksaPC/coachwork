import { useMemo } from 'preact/hooks';
import type { CarDesign } from '../../core/design';
import { realismScore } from '../../core/proportions';
import { helpTitle } from '../help-text';

/** Small realism badge (score vs the body class). Hints are in the tooltip. */
export function RealismBadge({ design }: { design: CarDesign }) {
  const r = useMemo(() => realismScore(design), [design]);
  const cls = r.score >= 80 ? 'ok' : 'warn';
  return <span class={`badge ${cls}`} data-testid="realism-badge" title={`${helpTitle('ui.realism') ?? ''}\n\n${r.hints.length ? r.hints.join('\n') : `Proportions match a typical ${r.classLabel}`}`}>Realism {r.score}</span>;
}
