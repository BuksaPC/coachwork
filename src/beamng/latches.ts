/**
 * Latches that open in play. Hinged panels (doors incl. gullwing/scissor, hood, trunk/tailgate) are held shut by
 * coupler node pairs instead of breakable latch beams, like vanilla doors:
 *
 *  - On the edge farthest from the hinge axis, each latch node of the panel carries `couplerTag`, `couplerStrength`,
 *    `couplerRadius` and `couplerLock`. A small partner node with the same `couplerTag` sits just inside the panel
 *    (on the body side) and is pinned to the body, so the pair couples when the panel closes. Both nodes list the
 *    `<group>_latch` break group, so crash damage still tears the latch off.
 *  - A per-panel `advancedCouplerControl` controller named `<panel>Coupler` (doorFLCoupler, hoodCoupler,
 *    trunkCoupler, ...) opens and closes the pair, and a clickable `triggers` quad on the latch edge is linked to it
 *    through `triggerEventLinks`, so the player can click the panel to toggle it.
 *
 * Removed panels and bolt-on panels (hinge "none") never reach this module and so get no couplers.
 * The settle simulator reads a coupled pair as one strong breakable beam (see loadVehicle in jbeam.ts).
 */
import type { Vec3 } from '../core/mesh';
import { anchors, addNode, v3, type BuildCtx } from './ctx';
import { FLT_MAX, type Part, type Props } from './jbeam';

export const COUPLER_RADIUS = 0.05;

export interface LatchSpec {
  /** Panel id, e.g. door_FL. */
  id: string;
  kind: string;
  hinge: string;
  /** Panel node group, the latch break group is `${group}_latch`. */
  group: string;
  /** Node id prefix of the panel. */
  pfx: string;
  /** Latch strength in N (already scaled by material and crash strength). */
  strength: number;
  /** Outward panel normal. */
  normal: Vec3;
  /** Panel grid nodes on the latch edge. */
  latchNodes: string[];
  /** Panel grid nodes ordered from farthest to nearest to the hinge line, for the trigger quad. */
  byDistance: string[];
}

export interface LatchBuild {
  /** Controller / electrics name, e.g. doorFLCoupler. */
  name: string;
  tags: string[];
  panelNodes: string[];
  partnerNodes: string[];
  triggerNodes: string[];
}

/** `door_FL` -> `doorFLCoupler`, `hood` -> `hoodCoupler`. */
export const couplerName = (panelId: string) => `${panelId.replace(/[^A-Za-z0-9]/g, '')}Coupler`;

const labelOf = (id: string) => id.replace(/_/g, ' ');

export function addLatches(ctx: BuildCtx, part: Part, spec: LatchSpec): LatchBuild {
  const name = couplerName(spec.id);
  const breakGroup = `${spec.group}_latch`;
  const out: LatchBuild = { name, tags: [], panelNodes: [], partnerNodes: [], triggerNodes: [] };
  spec.latchNodes.forEach((nid, k) => {
    const tag = `${spec.id}_latch${k}`;
    const info = ctx.nodes.get(nid)!;
    const coupler: Props = { couplerTag: tag, couplerStrength: Math.round(spec.strength), couplerRadius: COUPLER_RADIUS, couplerLock: true, breakGroup };
    Object.assign(part.nodes.find((n) => n.id === nid)!.props, coupler);
    // partner on the body side of the panel skin, pinned to the body
    const pid = `${spec.pfx}lp${k}`;
    const ppos = v3.sub(info.pos, v3.scale(spec.normal, 0.03));
    addNode(ctx, part, pid, ppos, 1.5, { group: spec.group, collision: false, selfCollision: false, ...coupler });
    for (const t of anchors(ctx.bodyNodes, ctx.nodes.get(pid)!.pos, 3)) part.beam(pid, t.id, { beamSpring: 1501000, beamDamp: 600, beamDeform: FLT_MAX, beamStrength: FLT_MAX });
    out.tags.push(tag);
    out.panelNodes.push(nid);
    out.partnerNodes.push(pid);
  });

  // clickable area: four distinct panel nodes on the latch edge side
  const quad = [...new Set([...spec.latchNodes, ...spec.byDistance])].slice(0, 4);
  while (quad.length < 4) quad.push(quad[quad.length - 1]);
  out.triggerNodes = quad;
  part.data.controller = [
    ['fileName'],
    [
      'advancedCouplerControl',
      {
        name,
        uiName: `${labelOf(spec.id)} latch (${spec.hinge === 'none' ? 'fixed' : `${spec.hinge} hinge`})`,
        couplerNodes: out.panelNodes.map((n, i) => [n, out.partnerNodes[i]]),
        groupType: 'autoCoupling',
        closeForceMagnitude: 2000,
        closeForceDuration: 0.25,
        openForceMagnitude: 1500,
        openForceDuration: 0.25,
        breakGroupNames: [breakGroup],
        electricsName: name
      }
    ]
  ];
  part.data.triggers = [['id1:', 'id2:', 'id3:', 'id4:'], { triggerEventId: `${name}_click`, triggerSize: 0.05 }, [...quad]];
  part.data.triggerEventLinks = [['triggerEvent:', 'targetEvent', 'targetId', 'targetOperation', 'targetValue'], [`${name}_click`, 'toggle', name, 'set', 1]];
  return out;
}
