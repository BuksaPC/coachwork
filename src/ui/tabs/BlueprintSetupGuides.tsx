/** Faint proportion guides of the side view (panel canvas): ground, wheel centres, the overall length box and the height line. */
import { setupGuides } from '../../body/blueprint-setup';
import { designStore } from '../state/app';
import { useStore } from '../state/store';

export function SetupGuideLines() {
  const g = useStore(designStore.state, (s) => setupGuides(s.design));
  const y = -g.height;
  return (
    <g class="bp-setup-guides" pointer-events="none" data-testid="bp-setup-guides">
      <rect x={g.frontLimit} y={y} width={g.rearLimit - g.frontLimit} height={g.height} />
      <line x1={g.wheelF.h} x2={g.wheelF.h} y1={y} y2={0} /><line x1={g.wheelR.h} x2={g.wheelR.h} y1={y} y2={0} />
      <line x1={g.frontLimit} x2={g.rearLimit} y1={-g.wheelF.r} y2={-g.wheelR.r} />
      <text x={g.frontLimit} y={y - 0.03} font-size={0.07}>length {g.length.toFixed(2)} m, height {g.height.toFixed(2)} m</text>
    </g>
  );
}
