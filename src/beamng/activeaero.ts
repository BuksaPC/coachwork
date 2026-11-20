/**
 * Active rear wing: an optional fixture parameter `active` (none | speed-raise | airbrake) on installed spoilers and
 * wings. The wing's trailing-edge mount beams become `hydros` so the wing angle changes in play, driven by an
 * electrics value like vanilla adjustable wings:
 *
 *  - speed-raise: `inputSource` `wheelspeed` (m/s) scaled by `inputFactor` 1/40, so the trailing edge rises with speed;
 *  - airbrake: `inputSource` `brake`, the wing flips up under braking.
 *
 * A `$wingtravel_<id>` variable (range 0..2, default 1) scales the hydro `factor`, so the player tunes the angle
 * range in the vehicle tuning menu. The hydros live in the fixture part, so removing the wing removes them.
 */
import { v3, type BuildCtx } from './ctx';
import type { Part, Props } from './jbeam';

export type ActiveMode = 'none' | 'speed-raise' | 'airbrake';
export const ACTIVE_MODES: [ActiveMode, string][] = [
  ['none', 'Fixed'],
  ['speed-raise', 'Raises with speed'],
  ['airbrake', 'Airbrake (tilts under braking)']
];

export const activeModeOf = (v: unknown): ActiveMode => (v === 'speed-raise' || v === 'airbrake' ? v : 'none');

const SOURCES: Record<Exclude<ActiveMode, 'none'>, Props> = {
  'speed-raise': { inputSource: 'wheelspeed', inputFactor: 0.025, inLimit: 1, outLimit: 0, inRate: 0.8, outRate: 0.8 },
  airbrake: { inputSource: 'brake', inputFactor: 1, inLimit: 1, outLimit: 0, inRate: 3, outRate: 1.5 }
};

/** Name of the tuning variable of a wing instance (safe id from the fixture instance). */
export const wingVariable = (instId: string) => `$wingtravel_${instId}`;

/**
 * Converts the trailing-edge (rear, +y) mount beams of one wing node box into hydros. `ids` are the box nodes. When
 * the box has no trailing-edge mount beam, new hydros link its rear bottom nodes to their nearest mount targets.
 * Returns the number of hydros written.
 */
export function addActiveWing(ctx: BuildCtx, part: Part, instId: string, mode: ActiveMode, group: string, ids: string[]): number {
  if (mode === 'none') return 0;
  const pos = (id: string) => ctx.nodes.get(id)!.pos;
  const yMax = Math.max(...ids.map((i) => pos(i)[1]));
  const yMin = Math.min(...ids.map((i) => pos(i)[1]));
  const rear = new Set(ids.filter((i) => pos(i)[1] > (yMax + yMin) / 2));
  const mount = (b: { props: Props }) => b.props.breakGroup === `${group}_mount`;
  let chosen = part.beams.filter((b) => mount(b) && rear.has(b.a));
  if (!chosen.length) chosen = part.beams.filter(mount).slice(0, 2);
  // one hydro per trailing node keeps the wing a rigid box that pivots; limit to two to stay cheap
  const perNode = new Map<string, typeof chosen>();
  for (const b of chosen) perNode.set(b.a, [...(perNode.get(b.a) ?? []), b]);
  const picks = [...perNode.values()].slice(0, 2).map((l) => l[0]);
  const variable = wingVariable(instId);
  for (const b of picks) {
    const L = Math.max(0.05, v3.dist(pos(b.a), pos(b.b)));
    const k = Math.round(Math.min(0.6, Math.max(0.05, 0.08 / L)) * 1000) / 1000;
    part.beams.splice(part.beams.indexOf(b), 1);
    part.hydro(b.a, b.b, { ...b.props, ...SOURCES[mode as Exclude<ActiveMode, 'none'>], factor: `$=${variable}*${k}`, name: `wing_${instId}` });
  }
  if (picks.length) {
    const rowsNow = (part.data.variables as unknown[][] | undefined) ?? [['name', 'type', 'unit', 'category', 'default', 'min', 'max', 'title', 'description']];
    if (!rowsNow.some((r) => r[0] === variable))
      rowsNow.push([variable, 'range', '', 'Aero', 1, 0, 2, 'Active wing travel', mode === 'airbrake' ? 'How far the wing tilts when braking' : 'How far the wing rises with speed', { minDis: 0, maxDis: 200 }]);
    part.data.variables = rowsNow;
  }
  return picks.length;
}
