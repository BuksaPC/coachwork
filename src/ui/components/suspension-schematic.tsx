/** Front-view schematic of one suspension corner, drawn from the solved linkage at a chosen wheel travel. */
import { contactPatch, instantCentre, isRigid, solvePose, type Hardpoints, type Pose, type V2 } from '../../suspension/kinematics';
import type { AxleSuspension } from '../../suspension/model';
import { humanizeIdentifier } from './display-labels';

const W = 360,
  H = 270;

const rotP = (p: V2, a: number): V2 => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];

export function SuspensionSchematic({ s, travel, rideHeight, tyreWidth }: { s: AxleSuspension; travel: number; rideHeight: number; tyreWidth: number }) {
  const hp: Hardpoints = s.hp;
  const T = s.dims.halfTrack;
  const x0 = -0.12,
    x1 = T + 0.3,
    z0 = -0.03,
    z1 = 0.82;
  const k = Math.min((W - 16) / (x1 - x0), (H - 16) / (z1 - z0));
  const X = (y: number) => 8 + (y - x0) * k;
  const Z = (z: number) => H - 8 - (z - z0) * k;
  const rigid = isRigid(hp.type);
  const pose: Pose = solvePose(hp, travel - rideHeight) ?? { y: hp.WC[0], z: hp.WC[1] + travel, a: 0 };
  const wc: V2 = [pose.y, pose.z];
  const w = (p: V2): V2 => {
    const r = rotP([p[0] - hp.WC[0], p[1] - hp.WC[1]], pose.a);
    return [wc[0] + r[0], wc[1] + r[1]];
  };
  const LO = w(hp.LO);
  const UO = w(hp.UO);
  const cp = contactPatch(hp, s.dims, pose);
  const tyreH = s.dims.tyreRadius * 2;
  const line = (a: V2, b: V2, cls: string) => <line class={cls} x1={X(a[0])} y1={Z(a[1])} x2={X(b[0])} y2={Z(b[1])} />;
  const dot = (p: V2, r = 3) => <circle class="sch-joint" cx={X(p[0])} cy={Z(p[1])} r={r} />;
  const ic = !rigid ? instantCentre(hp, pose) : null;
  // roll-centre construction line from the contact patch through the instant centre to the centreline
  let rc: number | null = null;
  let icLine: [V2, V2] | null = null;
  if (ic) {
    const d: V2 = ic.ic ? [ic.ic[0] - cp[0], ic.ic[1] - cp[1]] : ic.dir;
    if (Math.abs(d[0]) > 1e-9) {
      const zAt = (y: number) => cp[1] + (d[1] / d[0]) * (y - cp[0]);
      rc = zAt(0);
      icLine = [cp, [0, zAt(0)]];
    }
  }
  const ground = hp.WC[1] - s.dims.tyreRadius;
  const rcShown = rc !== null ? rc - ground : s.rollCentre;
  const bodyTop = 0.78;
  const axleBeam = rigid;
  const springFrom: V2 = axleBeam ? [wc[0] - 0.05, wc[1] - 0.06] : LO;
  const springTop = hp.Top;
  return (
    <svg class="susp-sketch" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Front-view schematic of the ${humanizeIdentifier(hp.type)} suspension at ${(travel * 1000).toFixed(0)} mm of wheel travel`} data-testid="susp-schematic">
      <line class="sch-ground" x1={X(x0)} x2={X(x1)} y1={Z(0)} y2={Z(0)} />
      <rect class="sch-body" x={X(x0)} y={Z(bodyTop)} width={X(Math.max(hp.LI[0], hp.UI[0]) + 0.03) - X(x0)} height={Z(0.14) - Z(bodyTop)} rx="4" />
      <text class="sch-label" x={X(x0) + 6} y={Z(bodyTop) + 14}>body</text>
      <line class="sch-cl" x1={X(0)} x2={X(0)} y1={Z(0)} y2={Z(bodyTop)} />
      {icLine && <line class="sch-ic" x1={X(icLine[0][0])} y1={Z(icLine[0][1])} x2={X(icLine[1][0])} y2={Z(icLine[1][1])} />}
      <g transform={`translate(${X(wc[0])} ${Z(wc[1])}) rotate(${(-pose.a * 180) / Math.PI})`}>
        <rect class="sch-tyre" x={(-tyreWidth / 2) * k} y={(-tyreH / 2) * k} width={tyreWidth * k} height={tyreH * k} rx={0.03 * k} />
        <line class="sch-hub" x1={0} x2={0} y1={(-tyreH / 2 + 0.05) * k} y2={(tyreH / 2 - 0.05) * k} />
      </g>
      {!axleBeam && (
        <>
          {hp.type !== 'macpherson' && line(hp.UI, UO, 'sch-arm')}
          {line(hp.LI, LO, 'sch-arm')}
          {line(LO, UO, 'sch-knuckle')}
          {hp.type !== 'macpherson' && dot(hp.UI)}
          {dot(hp.LI)}
          {dot(LO)}
          {dot(UO)}
          {hp.type === 'macpherson' && hp.strutTop && line(UO, hp.strutTop, 'sch-knuckle')}
        </>
      )}
      {axleBeam && (
        <>
          {line([0, wc[1]], wc, 'sch-axle')}
          {hp.type === 'torsion_beam' ? <rect class="sch-joint" x={X(0) - 3} y={Z(wc[1]) - 3} width={X(wc[0]) - X(0)} height="6" /> : dot([0, wc[1]], 6)}
          {hp.type !== 'torsion_beam' && line([0.05, ground + (hp.lateralHeight ?? 0.3)], [T - 0.1, ground + (hp.lateralHeight ?? 0.3) + (pose.z - hp.WC[1])], 'sch-arm')}
        </>
      )}
      {line(springFrom, springTop, 'sch-spring')}
      {dot(springTop, 2.5)}
      <circle class="sch-rc" cx={X(0)} cy={Z(rcShown + ground)} r="5" />
      <text class="sch-label strong" x={X(0) + 9} y={Z(rcShown + ground) + 4}>RC {(rcShown * 1000).toFixed(0)} mm</text>
      <circle class="sch-cp" cx={X(cp[0])} cy={Z(cp[1])} r="3" />
    </svg>
  );
}
