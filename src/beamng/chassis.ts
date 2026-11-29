/**
 * Suspension, steering, brakes and wheels (pressureWheels) per axle.
 *
 * Every corner has a rigid knuckle: axle nodes (node1 outer, node2 inner, as in vanilla cars), lower and upper ball
 * joints, a steering-arm/toe-link node behind the axle and a brake-arm node. The suspension type decides which
 * links tie the knuckle to body-side mount nodes (each mount is anchored to the body by four beams):
 *   double_wishbone  2 lower + 2 upper links + tie rod                         (5 constraints → 1 dof: travel)
 *   multilink        2 upper links, lower lateral link, lower leading link, toe link
 *   macpherson       lower wishbone (A-arm); the knuckle's upper node slides along a `rails` strut axis (vanilla
 *                    `slidenodes`) between two body-fixed nodes, the spring/damper runs along that axis
 *   pushrod          double wishbone; spring/damper inboard on a bell crank rotating about a body-fixed axis
 *   torsion_beam     rigid trailing arms hinged on body pivots, twist beam = torsionbar between the arms
 *   solid_axle_coil  rigid axle housing, 2 trailing links + central upper link + panhard rod (3-link)
 *   solid_axle_leaf  same kinematics with long half-leaf links from the spring eyes, extra roll stiffness
 * Springs and dampers run from a node that moves 1:1 with the wheel; their motion ratio is computed and the wheel
 * rates from the sliders are converted to beam rates. Static preload comes from precompressionRange = F/k so the
 * car sits at the design ride height whatever the spring rate (as vanilla coilovers do).
 */
import { openWheels } from '../body/open-wheel';
import type { TireSpec } from '../core/contracts';
import type { Vec3 } from '../core/mesh';
import { axleBrake, baseDiscMass, massFactor, torqueFactor, ventingCoef } from '../analysis/brakes';
import { compoundOf } from '../core/tyre-compounds';
import { addNode, anchors, sfx, sideSign, v3, type BuildCtx, type NodeInfo } from './ctx';
import { FLT_MAX, Part, type JBeam, type Props } from './jbeam';
import { axleValues, type AxleValues, type SuspensionType } from './params';
import { axleDims, hardpoints } from '../suspension/kinematics';
import { effectiveProgressive, geoOptionsOf, pivotTilt } from '../suspension/model';

export interface SpringInfo {
  beam: JBeam;
  corner: string; // FL..RR
  motionRatio: number;
  kBeam: number;
}

export interface AxleBuild {
  part: Part;
  axle: 'F' | 'R';
  type: SuspensionType;
  wheelNames: string[];
  springs: SpringInfo[];
  /** Node the drive torque reacts on (diff or axle housing centre). */
  diffNode: string | null;
  unsprungKg: number;
  hubGroups: Record<string, string>; // corner -> knuckle node group
  variables: unknown[];
}

const RIGID = { beamSpring: 3001000, beamDamp: 120, beamDeform: 90000, beamStrength: 320000 };
const LINK = { beamSpring: 2501000, beamDamp: 300, beamDeform: 60000, beamStrength: 260000 };
const MOUNT = { beamSpring: 2001000, beamDamp: 400, beamDeform: 70000, beamStrength: 300000 };

export function buildAxle(ctx: BuildCtx, axle: 'F' | 'R', driven: boolean): AxleBuild {
  const { layout, vid, chassis } = ctx;
  const av = axleValues(ctx.chassis, axle === 'F' ? 'front' : 'rear');
  const tire: TireSpec = axle === 'F' ? ctx.tires.front : ctx.tires.rear;
  const y = axle === 'F' ? layout.frontAxleY : layout.rearAxleY;
  const zc = axle === 'F' ? layout.hubZFront : layout.hubZRear;
  const T = (axle === 'F' ? layout.trackFront : layout.trackRear) / 2;
  const steered = axle === 'F';
  const dir = axle === 'F' ? -1 : 1; // away from the cabin
  const P = axle === 'F' ? 'f' : 'r';
  const A = axle;
  const part = new Part(`${vid}_suspension_${A}`, `${vid}_suspension_${A}`, {
    name: `${axle === 'F' ? 'Front' : 'Rear'} suspension (${av.type.replace(/_/g, ' ')})`,
    authors: ctx.design.meta.author || 'Coachwork',
    value: 1500
  });
  const variables: unknown[] = [['name', 'type', 'unit', 'category', 'default', 'min', 'max', 'title', 'description']];
  const vr = (name: string, unit: string, cat: string, def: number, min: number, max: number, title: string, desc: string, extra: Props = {}) => {
    const lo = Math.min(min, def),
      hi = Math.max(max, def);
    variables.push([name, 'range', unit, cat, round6(def), round6(lo), round6(hi), title, desc, { subCategory: axle === 'F' ? 'Front' : 'Rear', ...extra }]);
  };

  const rimR = Math.max(0.12, Math.min(tire.rimRadius, tire.radius - 0.04));
  const hw = Math.min(0.2, Math.max(0.07, tire.width / 2));
  const kx = Math.max(0.15, T - hw - 0.03);
  const zlow = zc - 0.62 * rimR;
  const zup = zc + 0.75 * rimR;
  const solid = av.type === 'solid_axle_coil' || av.type === 'solid_axle_leaf';
  // Suspension geometry options (arm angles and ratio, strut angle, roll-centre target, anti-pitch tilt). With every option on
  // auto and 0 % anti-pitch the hardpoints are the geometry this builder always produced.
  const hp = hardpoints(av.type, axleDims(axle === 'F' ? layout.trackFront : layout.trackRear, zc, tire), geoOptionsOf(av), Math.max(0.32, av.travelBump * 1.5 + 0.14));
  const tilt = pivotTilt(av, axle === 'F' ? 'front' : 'rear', 0.33 * layout.height, layout.wheelbase);
  const torsion = av.type === 'torsion_beam';
  const macp = av.type === 'macpherson';
  const rails: Record<string, Props> = {};
  const slides: unknown[] = [['nodeID', 'railName', 'attached', 'fixToRail', 'tolerance', 'spring', 'strength', 'capStrength']];
  const springs: SpringInfo[] = [];
  const hubGroups: Record<string, string> = {};
  const wheelNames: string[] = [];
  let unsprung = 0;
  const susGroup = `${vid}_suspension_${A}`;

  const node = (id: string, pos: Vec3, mass: number, props: Props = {}): NodeInfo => {
    unsprung += 0;
    return addNode(ctx, part, id, pos, mass, { group: susGroup, collision: true, selfCollision: false, frictionCoef: 0.5, nodeMaterial: '|NM_METAL', ...props });
  };
  const beam = (a: string, b: string, props: Props) => part.beam(a, b, props);
  /** Body-side mount: a node anchored to the body with four beams. */
  const mount = (id: string, pos: Vec3, mass = 3): string => {
    if (openWheels(ctx.design.body.values)) {
      const half = Math.max(0.12, layout.width / 2 - 0.07);
      pos = [Math.max(-half, Math.min(half, pos[0])), pos[1], pos[2]];
    }
    node(id, pos, mass);
    const anc = anchors(ctx.bodyNodes, pos, 4);
    for (const n of anc) beam(id, n.id, { ...MOUNT, breakGroup: `${vid}_subframe_${A}` });
    return id;
  };

  // ---- knuckles ----
  const camberRad = (av.camber * Math.PI) / 180;
  const toeRad = (av.toe * Math.PI) / 180;
  const corners: { side: 'L' | 'R'; name: string; s: number; k: Record<string, string> }[] = [];
  const brakeScale = chassis['brakes.discScale'] as number;
  for (const side of ['L', 'R'] as const) {
    const s = sideSign(side);
    const name = `${A}${side}`;
    const x = sfx(side);
    const id = (base: string) => `${P}${base}${x}`;
    const wc: Vec3 = [s * T, y, zc];
    let pts: Record<string, Vec3> = {
      n1: [s * (T + hw), y, zc],
      n2: [s * (T - hw), y, zc],
      low: [s * kx, y, zlow],
      up: [s * hp.UO[0], y, hp.UO[1]],
      tie: [s * (kx - 0.01), y + 0.13, zc - 0.03],
      arm: [s * kx, y - 0.11, zc + 0.04]
    };
    if (solid || torsion) {
      // rigid axles: bake static camber/toe into the geometry (no adjustable links)
      pts = Object.fromEntries(Object.entries(pts).map(([k, p]) => [k, rotateAbout(p, wc, -s * camberRad, s * toeRad)]));
    } else if (macp) {
      // strut: the sliding rail fixes the kingpin axis, so static camber and caster are baked into the knuckle
      pts = Object.fromEntries(Object.entries(pts).map(([k, p]) => [k, rotateAbout(p, wc, -s * camberRad, 0)]));
      if (steered) pts.low = [pts.low[0], pts.low[1] - (pts.up[2] - pts.low[2]) * Math.tan((av.caster * Math.PI) / 180), pts.low[2]];
    }
    const masses = { n1: 4, n2: 4, low: 7.5 * brakeScale, up: 4.5, tie: 4, arm: 4 * brakeScale };
    const ids: Record<string, string> = {
      n1: id('w1') + x, // outer axle node, BeamNG style "fw1ll"
      n2: id('w1'),
      low: id('h1'),
      up: id('h4'),
      tie: id('h3'),
      arm: id('h5')
    };
    const hubGroup = `${vid}_hub_${name}`;
    for (const [k, nid] of Object.entries(ids)) {
      const groups = k === 'n1' || k === 'n2' ? [`wheelhub_${name}`, hubGroup] : [hubGroup];
      node(nid, pts[k], masses[k as keyof typeof masses], { group: groups });
      if (k === 'n1' || k === 'n2') part.nodes[part.nodes.length - 1].posExpr = [`$=${round6(pts[k][0])}+(${s})*$trackoffset_${A}`, round6(pts[k][1]), round6(Math.max(0.03, pts[k][2]))];
      unsprung += masses[k as keyof typeof masses];
    }
    hubGroups[name] = hubGroup;
    const list = Object.values(ids);
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const props: Props = { ...RIGID, breakGroup: `wheel_${name}` };
        if ((list[i] === ids.n2 && list[j] === ids.low) || (list[i] === ids.low && list[j] === ids.n2)) props.name = `axle_${name}`;
        // A rigid knuckle pinned at the two kingpin nodes (low, up) still rotates about that line, so a steered
        // solid axle keeps every pair too; only the low-up pair is left to the housing (avoids a duplicate beam).
        if (solid && ((list[i] === ids.low && list[j] === ids.up) || (list[i] === ids.up && list[j] === ids.low))) continue;
        beam(list[i], list[j], props);
      }
    corners.push({ side, name, s, k: ids });
    wheelNames.push(name);
  }

  // ---- links per type ----
  const L = corners.find((c) => c.side === 'L')!,
    R = corners.find((c) => c.side === 'R')!;
  const springTargets: Record<string, { from: string; top: Vec3 }> = {};
  let diffNode: string | null = null;
  let camberLink: { beams: JBeam[]; p: number } | null = null;
  const camberBeams: JBeam[] = [];
  const casterBeams: JBeam[] = [];
  const toeBeams: JBeam[] = [];
  let pCamber = 1,
    pCaster = 1,
    pToe = 1;

  const linkBeam = (a: string, b: string, extra: Props = {}) => beam(a, b, { ...LINK, ...extra });
  const pos = (id: string) => ctx.nodes.get(id)!.pos;

  if (!solid && !torsion) {
    for (const c of corners) {
      const s = c.s,
        x = sfx(c.side),
        k = c.k;
      const xiL = hp.LI[0];
      const xiU = hp.UI[0];
      const lf = mount(`${P}x1${x}`, [s * xiL, y - 0.17, hp.LI[1] - 0.17 * tilt]);
      const lr = mount(`${P}x2${x}`, [s * xiL, y + 0.17, hp.LI[1] + 0.17 * tilt]);
      let uf: string, ur: string;
      if (macp) {
        uf = '';
        ur = '';
      } else if (av.type === 'multilink') {
        uf = mount(`${P}x3${x}`, [s * xiU, y - 0.2, hp.UI[1] - 0.2 * tilt]);
        ur = mount(`${P}x4${x}`, [s * xiU, y + 0.2, hp.UI[1] + 0.02 + 0.2 * tilt]);
      } else {
        uf = mount(`${P}x3${x}`, [s * xiU, y - 0.12, hp.UI[1] - 0.12 * tilt]);
        ur = mount(`${P}x4${x}`, [s * xiU, y + 0.12, hp.UI[1] + 0.12 * tilt]);
      }
      // lower links (caster adjust on the rear lower link, like vanilla)
      const lfBeam = linkBeam(k.low, lf);
      if (av.type === 'multilink') {
        const ll = mount(`${P}x6${x}`, [s * xiL, y - 0.32, zc + 0.02]);
        linkBeam(k.arm, ll);
        linkBeam(k.low, lr);
      } else {
        const b = beam(k.low, lr, { ...LINK });
        if (steered) casterBeams.push(b);
      }
      if (macp) {
        // strut: camber is adjusted on the lower arm's front link (the rail fixes the top), caster on the rear link
        camberBeams.push(lfBeam);
      } else {
        // upper links carry the camber adjustment
        const u1 = beam(k.up, uf, { ...LINK });
        const u2 = beam(k.up, ur, { ...LINK });
        camberBeams.push(u1, u2);
      }
      // geometric precompression for camber / caster from the first corner
      if (c === L && !macp) {
        const h = pos(k.up)[2] - pos(k.low)[2];
        const d = v3.norm(v3.sub(pos(k.up), pos(uf)));
        const dx = s * h * Math.tan((av.camber * Math.PI) / 180); // + = top outward
        pCamber = 1 + (d[0] * dx) / v3.dist(pos(k.up), pos(uf));
        if (steered) {
          const dl = v3.norm(v3.sub(pos(k.low), pos(lr)));
          const dy = -h * Math.tan((av.caster * Math.PI) / 180); // lower joint forward for positive caster
          pCaster = 1 + (dl[1] * dy) / v3.dist(pos(k.low), pos(lr));
        }
      }
      // spring/damper
      if (av.type === 'pushrod') {
        springTargets[c.name] = { from: buildRocker(ctx, part, c, P, x, s, kx, y, zc, zlow, mount, node), top: [0, 0, 0] };
      } else {
        let top: Vec3 = [s * (kx - 0.17), y, zc + 0.38];
        if (macp) {
          // strut axis through the kingpin (low -> up) extended to the tower; rail ends are body-fixed mounts
          const d = v3.norm(v3.sub(pos(k.up), pos(k.low)));
          const reach = Math.max(0.32, av.travelBump * 1.5 + 0.14);
          top = v3.add(pos(k.up), v3.scale(d, reach));
          const bot = mount(`${P}x4${x}`, v3.sub(pos(k.up), v3.scale(d, av.travelDroop + 0.05)));
          const railName = `strutrail_${c.name}`;
          rails[railName] = { 'links:': [bot, `${P}s1${x}`], looped: false, capped: true };
          slides.push([k.up, railName, true, true, 0, 2500000, FLT_MAX, FLT_MAX]);
        }
        springTargets[c.name] = { from: k.low, top };
      }
    }
  } else if (torsion) {
    for (const c of corners) {
      const s = c.s,
        x = sfx(c.side),
        k = c.k;
      const py = y - dir * 0.45;
      const pa = mount(`${P}p1${x}`, [s * Math.max(0.12, kx - 0.3), py, zc + 0.02 + tilt * (-dir * 0.45)], 3.5);
      const pb = mount(`${P}p2${x}`, [s * Math.max(0.2, kx - 0.12), py, zc + 0.02 + tilt * (-dir * 0.45)], 3.5);
      for (const kn of [k.low, k.up, k.arm, k.tie]) {
        linkBeam(kn, pa);
        linkBeam(kn, pb);
      }
      springTargets[c.name] = { from: k.low, top: [s * (kx - 0.12), y, zc + 0.32] };
    }
    const twist = 18000 * 0.45 * 0.45; // intrinsic twist-beam roll stiffness, Nm/rad
    part.torsionbars.push({ ids: [L.k.low, `${P}p2l`, `${P}p2r`, R.k.low], props: { spring: Math.round(twist), damp: 5, deform: 20000, strength: FLT_MAX } });
  } else {
    // solid axle housing: join the two knuckles' kingpin nodes, add a centre/diff node and a top node
    const housingMass = driven ? 30 : 18;
    diffNode = `${P}axc`;
    node(diffNode, [0, y, zc], housingMass * 0.6, { group: [susGroup, `${vid}_axle_${A}`] });
    const top = `${P}axt`;
    node(top, [0, y, zc + 0.14], housingMass * 0.4, { group: [susGroup, `${vid}_axle_${A}`] });
    unsprung += housingMass;
    const hs = [L.k.low, L.k.up, R.k.low, R.k.up, diffNode, top];
    for (let i = 0; i < hs.length; i++) for (let j = i + 1; j < hs.length; j++) beam(hs[i], hs[j], { ...RIGID, beamDeform: 120000 });
    const leaf = av.type === 'solid_axle_leaf';
    const reach = leaf ? 0.75 : 0.5;
    for (const c of corners) {
      const s = c.s,
        x = sfx(c.side);
      const m1 = mount(`${P}x1${x}`, [s * Math.max(0.2, kx - (leaf ? 0.06 : 0.2)), y - dir * reach, zlow + (leaf ? 0.1 : 0.04) + tilt * (-dir * reach)]);
      linkBeam(c.k.low, m1);
      springTargets[c.name] = { from: c.k.low, top: [s * Math.max(0.2, kx - 0.08), y, zc + 0.36] };
      if (!steered) {
        // the knuckle is pinned to the housing only at the kingpin nodes (low, up): without this it would be free to
        // rotate about that line. Tie it to the housing centre and top nodes (a non-steered axle end is rigid).
        for (const kn of [c.k.n2, c.k.tie, c.k.arm]) for (const hn of [diffNode, top]) beam(kn, hn, { ...RIGID, beamDeform: 120000 });
      }
    }
    const um = mount(`${P}x3`, [0, y - dir * (leaf ? 0.55 : 0.45), zc + 0.2]);
    linkBeam(top, um);
    const ph = mount(`${P}x5r`, [-Math.max(0.2, kx - 0.25), y + dir * 0.06, av.geoRollCentre !== undefined ? Math.max(0.05, 2 * av.geoRollCentre - zlow) : zlow + 0.06]);
    linkBeam(L.k.low, ph, { name: `panhard_${A}` });
    if (leaf) {
      // leaf pack roll stiffness and inter-leaf friction
      part.torsionbars.push({ ids: [L.k.low, `${P}x1l`, `${P}x1r`, R.k.low], props: { spring: Math.round(9000 * reach * reach), damp: 8, deform: 30000, strength: FLT_MAX } });
    }
  }

  // ---- steering / toe ----
  const factorFor = (rackLen: number) => (0.13 * Math.sin((chassis['steering.lock'] as number) * (Math.PI / 180))) / rackLen;
  if (solid && steered) {
    // Steered solid axle: a tie rod across the axle keeps toe constant as the axle moves, and the steering input is
    // a drag link (hydro) from the left steering arm to a body node, parallel to the panhard rod so the axle's
    // lateral arc does not steer it (classic solid-axle steering geometry).
    const tl = pos(L.k.tie),
      tr = pos(R.k.tie);
    const tie = beam(L.k.tie, R.k.tie, { ...LINK, beamSpring: 3001000, name: `tierod_${A}` });
    toeBeams.push(tie);
    const Lt = v3.dist(tl, tr);
    pToe = 1 + (2 * 0.13 * Math.sin(toeRad)) / Lt;
    const ph = pos(`${P}x5r`);
    const dl = mount(`${P}dl`, [ph[0], tl[1], tl[2]]);
    const len = v3.dist(tl, pos(dl));
    const ratio = chassis['steering.ratio'] as number;
    const lock = chassis['steering.lock'] as number;
    const h = part.hydro(L.k.tie, dl, {
      beamSpring: 4001000,
      beamDamp: 60,
      beamDeform: FLT_MAX,
      beamStrength: 250000,
      factor: round6(factorFor(len)),
      steeringWheelLock: Math.round(ratio * lock),
      inRate: 1.25,
      outRate: 1.25,
      name: `draglink_${A}`
    });
    ctx.protectedBeams.add(h);
  }
  for (const c of corners) {
    const s = c.s,
      x = sfx(c.side);
    const tp = pos(c.k.tie);
    const rackX = Math.max(0.16, Math.abs(tp[0]) - 0.32);
    if (solid && steered) continue;
    if (steered) {
      const rk = `${P}rk${x}`;
      node(rk, [s * rackX, tp[1], tp[2]], 3);
      const ru = mount(`${P}ru${x}`, [s * rackX, tp[1], tp[2] + 0.17]);
      const rf = mount(`${P}rf${x}`, [s * rackX, tp[1] - 0.17, tp[2]]);
      beam(rk, ru, { ...MOUNT });
      beam(rk, rf, { ...MOUNT });
      if (c === L) mount(`${P}rc`, [0, tp[1], tp[2]]);
      const rackLen = rackX;
      const ratio = chassis['steering.ratio'] as number;
      const lock = chassis['steering.lock'] as number;
      const h = part.hydro(rk, `${P}rc`, {
        beamSpring: 4001000,
        beamDamp: 60,
        beamDeform: FLT_MAX,
        beamStrength: 250000,
        factor: round6(s * factorFor(rackLen)),
        steeringWheelLock: Math.round(ratio * lock),
        inRate: 1.25,
        outRate: 1.25
      });
      ctx.protectedBeams.add(h);
      const t = beam(c.k.tie, rk, { ...LINK, beamSpring: 3001000, name: `tierod_${c.name}` });
      toeBeams.push(t);
    } else if (!torsion && !solid) {
      const tm = mount(`${P}rk${x}`, [s * rackX, tp[1], tp[2]]);
      toeBeams.push(beam(c.k.tie, tm, { ...LINK, name: `toelink_${c.name}` }));
    }
    if (c === L && toeBeams.length) {
      const tb = toeBeams[0];
      const d = v3.norm(v3.sub(pos(tb.a), pos(tb.b)));
      const Lt = v3.dist(pos(tb.a), pos(tb.b));
      // toe-in moves the steering arm (behind the axle) outward
      pToe = 1 + (d[0] * s * 0.13 * Math.sin(toeRad)) / Lt;
    }
  }
  void camberLink;

  if (macp) {
    part.data.rails = rails;
    part.data.slidenodes = slides;
  }

  // tuning variables for alignment
  if (camberBeams.length) {
    vr(`$camber_${A}`, '', 'Wheel Alignment', pCamber, pCamber - 0.04, pCamber + 0.04, 'Camber Adjust', 'Adjusts the wheel camber angle');
    for (const b of camberBeams) {
      b.props.beamPrecompression = `$camber_${A}`;
      b.props.beamPrecompressionTime = 0.5;
    }
  }
  if (casterBeams.length) {
    vr(`$caster_${A}`, '', 'Wheel Alignment', pCaster, pCaster - 0.02, pCaster + 0.02, 'Caster Adjust', 'Adjusts forward rake of the steering axis');
    for (const b of casterBeams) {
      b.props.beamPrecompression = `$caster_${A}`;
      b.props.beamPrecompressionTime = 0.5;
    }
  }
  if (toeBeams.length) {
    vr(`$toe_${A}`, '', 'Wheel Alignment', pToe, pToe - 0.02, pToe + 0.02, 'Toe Adjust', 'Adjusts the wheel toe-in angle');
    for (const b of toeBeams) {
      b.props.beamPrecompression = `$toe_${A}`;
      b.props.beamPrecompressionTime = 0.5;
    }
  }

  // ---- springs, dampers, bump stops ----
  const kWheel = av.springNmm * 1000;
  const adaptive = chassis['dampers.adaptive'] === true;
  const sportScale = Math.max(1, chassis['dampers.sportScale'] as number);
  const fastSplit = Math.abs(av.fastBump - 1) > 1e-6 || Math.abs(av.fastRebound - 1) > 1e-6;
  let mrSum = 0;
  for (const c of corners) {
    const t = springTargets[c.name];
    const x = sfx(c.side);
    let from = t.from,
      topId: string,
      mr: number;
    if (av.type === 'pushrod') {
      topId = `${P}sp${x}`;
      mr = pushrodRatio(ctx, c.k.low, `${P}bc1${x}`, `${P}bc2${x}`, `${P}bp1${x}`, `${P}bp2${x}`, topId);
      from = `${P}bc2${x}`;
    } else {
      topId = mount(`${P}s1${x}`, t.top, 8);
      if (macp) {
        // the rail's two body nodes sit outboard of the sill plane (coplanar anchors are soft sideways): brace the
        // rail as a rigid frame with the lower-arm mounts so it can carry the strut's side load
        const rb = `${P}x4${x}`;
        const brace = { beamSpring: 1501000, beamDamp: 200, beamDeform: 90000, beamStrength: 300000, breakGroup: `${vid}_subframe_${A}` };
        for (const o of [`${P}x1${x}`, `${P}x2${x}`]) {
          beam(rb, o, brace);
          beam(topId, o, brace);
        }
        beam(rb, topId, { ...brace, beamSpring: 2501000 });
      }
      const u = v3.norm(v3.sub(pos(topId), pos(from)));
      mr = Math.max(0.3, u[2]);
    }
    mrSum += mr;
    const kBeam = kWheel / (mr * mr);
    const sb = beam(from, topId, { beamType: '|NORMAL', beamSpring: `$spring_${A}`, beamDamp: 0, beamDeform: 400000, beamStrength: FLT_MAX });
    ctx.protectedBeams.add(sb);
    springs.push({ beam: sb, corner: c.name, motionRatio: mr, kBeam });
    const db = beam(from, topId, {
      beamType: '|BOUNDED',
      beamSpring: 0,
      beamDamp: adaptive ? `$=$damp_bump_${A}*(1+$damp_mode_${A}*${round6(sportScale - 1)})` : `$damp_bump_${A}`,
      beamDampRebound: adaptive ? `$=$damp_rebound_${A}*(1+$damp_mode_${A}*${round6(sportScale - 1)})` : `$damp_rebound_${A}`,
      ...(fastSplit
        ? {
            beamDampFast: `$=$damp_bump_${A}*${round6(av.fastBump)}${adaptive ? `*(1+$damp_mode_${A}*${round6(sportScale - 1)})` : ''}`,
            beamDampReboundFast: `$=$damp_rebound_${A}*${round6(av.fastRebound)}${adaptive ? `*(1+$damp_mode_${A}*${round6(sportScale - 1)})` : ''}`,
            beamDampVelocitySplit: round6(chassis['dampers.splitSpeed'] as number)
          }
        : {}),
      beamLongBound: 1,
      beamShortBound: 1,
      beamLimitSpring: 0,
      beamLimitDamp: 0,
      beamDeform: 400000,
      beamStrength: FLT_MAX,
      dampCutoffHz: 500
    });
    ctx.protectedBeams.add(db);
    const bs = beam(from, topId, {
      beamType: '|BOUNDED',
      beamSpring: 0,
      beamDamp: 0,
      beamLimitSpring: Math.round(kBeam * av.bumpStop),
      beamLimitDamp: Math.round((av.bump / (mr * mr)) * 0.6),
      beamLimitDampRebound: 0,
      shortBoundRange: round6(av.travelBump * av.bumpStopStart * mr),
      longBoundRange: round6(av.travelDroop * mr),
      boundZone: 0.02,
      beamDeform: 400000,
      beamStrength: FLT_MAX,
      dampCutoffHz: 500
    });
    ctx.protectedBeams.add(bs);
    if (effectiveProgressive(av) > 0) {
      // rising rate: a second, softer bound engaging at half the bump stop's distance; never limits on extension
      const pb = beam(from, topId, {
        beamType: '|BOUNDED',
        beamSpring: 0,
        beamDamp: 0,
        beamLimitSpring: Math.round(kBeam * effectiveProgressive(av)),
        beamLimitDamp: 0,
        shortBoundRange: round6(av.travelBump * av.bumpStopStart * 0.5 * mr),
        longBoundRange: round6((av.travelDroop + 1) * mr),
        boundZone: 0.04,
        beamDeform: 400000,
        beamStrength: FLT_MAX
      });
      ctx.protectedBeams.add(pb);
    }
  }
  const mrAvg = mrSum / corners.length;
  const kBeamDef = kWheel / (mrAvg * mrAvg);
  vr(`$spring_${A}`, 'N/m', 'Suspension', Math.round(kBeamDef), Math.round(kBeamDef * 0.3), Math.round(kBeamDef * 3), 'Spring Rate', 'Spring stiffness', { stepDis: 500 });
  vr(`$springheight_${A}`, '+m', 'Suspension', round6(av.rideHeight * mrAvg), -0.08, 0.12, 'Spring Height', 'Raise or lower the suspension height', { stepDis: 0.005 });
  const cb = av.bump / (mrAvg * mrAvg),
    cr = av.rebound / (mrAvg * mrAvg);
  vr(`$damp_bump_${A}`, 'N/m/s', 'Suspension', Math.round(cb), Math.round(cb * 0.2), Math.round(cb * 3), 'Bump Damping', 'Damper rate in compression', { stepDis: 50 });
  vr(`$damp_rebound_${A}`, 'N/m/s', 'Suspension', Math.round(cr), Math.round(cr * 0.2), Math.round(cr * 3), 'Rebound Damping', 'Damper rate in extension', { stepDis: 50 });

  if (adaptive) vr(`$damp_mode_${A}`, '', 'Suspension', 0, 0, 1, 'Damper Mode', `Comfort (0) to Sport (1): scales bump and rebound damping by up to ${round6(sportScale)}x`, { stepDis: 0.05, minDis: 0, maxDis: 100 });

  // ---- anti-roll bar (torsionbar, like vanilla) ----
  if (av.arbNmm > 0 && av.arbOn) {
    const armLen = 0.22;
    const zArb = (solid ? zc - 0.02 : zlow) + 0.14;
    const yArb = y - dir * armLen;
    const ax = Math.max(0.12, kx - 0.3);
    const al = mount(`${P}ab1l`, [ax, yArb, zArb], 2);
    const ar = mount(`${P}ab1r`, [-ax, yArb, zArb], 2);
    for (const c of corners) {
      const s = c.s,
        x = sfx(c.side);
      const e = `${P}ab2${x}`;
      const lp = pos(c.k.low);
      node(e, [s * Math.abs(lp[0]), y - dir * 0.0, zArb], 1.5);
      beam(e, al, { ...LINK });
      beam(e, ar, { ...LINK });
      beam(e, c.k.low, { ...LINK, name: `arb_link_${c.name}` });
    }
    const kt = av.arbNmm * 1000 * armLen * armLen;
    vr(`$arb_spring_${A}`, 'N/m', 'Suspension', Math.round(kt), 0, Math.round(kt * 4 + 1000), 'Anti-Roll Spring Rate', 'Stiffness of the anti-roll bar', { stepDis: 50 });
    part.torsionbars.push({ ids: [`${P}ab2l`, al, ar, `${P}ab2r`], props: { spring: `$arb_spring_${A}`, damp: 10, deform: 60000, strength: FLT_MAX } });
  }

  // ---- differential node for an independent driven axle ----
  if (driven && !diffNode) {
    diffNode = `${P}diff`;
    node(diffNode, [0, y + dir * 0.05, zc + 0.02], axle === 'F' ? 16 : 22);
    for (const n of anchors(ctx.bodyNodes, pos(diffNode), 5)) beam(diffNode, n.id, { ...MOUNT, breakGroup: `${vid}_subframe_${A}` });
  }

  // ---- wheels ----
  const av2 = av;
  part.data.pressureWheels = wheelRows(ctx, axle, tire, corners, driven, diffNode, av2);
  const tp = Math.max(1, Math.round((tire.pressurePsi + av.pressureDelta) * 10) / 10);
  vr(`$tirepressure_${A}`, 'psi', 'Wheels', tp, 0, Math.max(60, tp), 'Tire Pressure', 'Relative to atmospheric pressure', { stepDis: 0.5 });
  // tyre tuning (vanilla Wheels category): grip, softness, tyre spring scaling, load sensitivity, track spacer
  vr(`$tiregrip_${A}`, '', 'Wheels', round6(tire.grip), 0.4, 2.5, 'Tire Grip', 'Friction coefficient of the tyre compound', { stepDis: 0.01 });
  vr(`$tiresoftness_${A}`, '', 'Wheels', round6((chassis['tires.softness'] as number) + compoundOf(tire.compound ?? 'standard').softness), 0.1, 1.5, 'Tire Softness', 'Softer rubber (higher) grips more but wears and slides sooner', { stepDis: 0.01 });
  vr(`$tirestiffness_${A}`, 'x', 'Wheels', 1, 0.5, 2, 'Tire Stiffness', 'Scales the tyre carcass (tread, periphery, sidewall) spring rates', { stepDis: 0.01 });
  vr(`$tireloadsens_${A}`, '', 'Wheels', round6(0.000161 * (chassis['tires.loadSensitivity'] as number) * compoundOf(tire.compound ?? 'standard').loadSens), 0, 0.0006, 'Load Sensitivity', 'How fast grip falls with vertical load (loadSensitivitySlope)', { stepDis: 0.00001 });
  vr(`$tirenoload_${A}`, '', 'Wheels', 1.6, 0.5, 3, 'No-load Grip Coefficient', 'Grip multiplier at zero load (noLoadCoef)', { stepDis: 0.05 });
  vr(`$tirefullload_${A}`, '', 'Wheels', 0.5, 0.1, 1, 'Full-load Grip Coefficient', 'Grip multiplier at full load (fullLoadCoef)', { stepDis: 0.05 });
  vr(`$trackoffset_${A}`, '+m', 'Wheels', 0, -0.04, 0.1, 'Wheel Offset (Track Spacer)', 'Moves the wheel hub outward (+) or inward (-) to change the track width', { stepDis: 0.005 });
  part.data.variables = variables;
  return { part, axle: A, type: av.type, wheelNames, springs, diffNode, unsprungKg: unsprung, hubGroups, variables };
}

/** Bell crank for the pushrod layout. Returns the node the spring/damper starts from. */
function buildRocker(
  ctx: BuildCtx,
  part: Part,
  c: { k: Record<string, string> },
  P: string,
  x: string,
  s: number,
  kx: number,
  y: number,
  zc: number,
  zlow: number,
  mount: (id: string, pos: Vec3, mass?: number) => string,
  node: (id: string, pos: Vec3, mass: number, props?: Props) => NodeInfo
): string {
  const low = ctx.nodes.get(c.k.low)!.pos;
  const piv: Vec3 = [s * Math.max(0.14, kx - 0.38), y, zc + 0.28];
  const p1 = mount(`${P}bp1${x}`, [piv[0], y - 0.07, piv[2]], 3);
  const p2 = mount(`${P}bp2${x}`, [piv[0], y + 0.07, piv[2]], 3);
  const r = 0.09;
  const dp = v3.norm(v3.sub(piv, low));
  // crank arm 1 perpendicular to the pushrod (in the x-z plane), pointing outboard
  let n1: Vec3 = [-dp[2], 0, dp[0]];
  if (n1[0] * s < 0) n1 = v3.scale(n1, -1);
  const bc1 = `${P}bc1${x}`,
    bc2 = `${P}bc2${x}`;
  node(bc1, v3.add(piv, v3.scale(n1, r)), 4);
  node(bc2, v3.add(piv, [0, 0, r]), 4);
  const rig = { beamSpring: 2501000, beamDamp: 120, beamDeform: 80000, beamStrength: 300000 };
  for (const a of [bc1, bc2]) {
    part.beam(a, p1, rig);
    part.beam(a, p2, rig);
  }
  part.beam(bc1, bc2, rig);
  part.beam(c.k.low, bc1, { ...rig, name: `pushrod_${P}${x}` });
  // spring seat: horizontal, inboard of the upper crank node
  const top = ctx.nodes.get(bc2)!.pos;
  mount(`${P}sp${x}`, [top[0] - s * 0.3, top[1], top[2]], 8);
  void zlow;
  return bc2;
}

/** Motion ratio of the pushrod bell crank: spring length change per unit of wheel travel (compression positive). */
function pushrodRatio(ctx: BuildCtx, low: string, bc1: string, bc2: string, p1: string, p2: string, seat: string): number {
  const P = (id: string) => ctx.nodes.get(id)!.pos;
  const axisP = v3.scale(v3.add(P(p1), P(p2)), 0.5);
  const axis = v3.norm(v3.sub(P(p2), P(p1)));
  const dpush = v3.norm(v3.sub(P(bc1), P(low)));
  const t1 = v3.cross(axis, v3.sub(P(bc1), axisP));
  const dphi = dpush[2] / v3.dot(t1, dpush); // per metre of wheel travel
  const t2 = v3.cross(axis, v3.sub(P(bc2), axisP));
  const sdir = v3.norm(v3.sub(P(bc2), P(seat)));
  const dLs = dphi * v3.dot(t2, sdir);
  return Math.max(0.3, Math.abs(dLs));
}

function wheelRows(
  ctx: BuildCtx,
  axle: 'F' | 'R',
  tire: TireSpec,
  corners: { side: 'L' | 'R'; name: string; s: number; k: Record<string, string> }[],
  driven: boolean,
  diffNode: string | null,
  av: AxleValues
): unknown[] {
  const ch = ctx.chassis;
  const A = axle;
  const rays = 16;
  const tireMass = 8.5 * Math.pow(tire.radius / 0.32, 2) * (tire.width / 0.225);
  const rimMass = 9 * Math.pow(tire.rimRadius / 0.22, 2) * (tire.width / 0.225);
  const tireNode = Math.max(0.12, tireMass / (2 * rays));
  const hubNode = Math.max(0.25, rimMass / (2 * rays));
  const hubK = Math.round(1.6e6 * hubNode);
  const side = ch['tires.sidewall'] as number;
  const bias = ch['brakes.bias'] as number;
  const total = ch['brakes.torque'] as number;
  const hw = axleBrake(ch, tire, axle === 'F' ? 'front' : 'rear');
  const discR = hw.discR;
  const tf = torqueFactor(hw);
  const tcomp = compoundOf(tire.compound ?? 'standard');
  const header = ['name', 'hubGroup', 'group', 'node1:', 'node2:', 'nodeS', 'nodeArm:', 'wheelDir'];
  const common: Props = {
    hasTire: true,
    numRays: rays,
    radius: round6(tire.radius),
    tireWidth: round6(tire.width * 0.95),
    hubRadius: round6(Math.min(tire.rimRadius, tire.radius - 0.03)),
    hubWidth: round6(tire.width * 0.9),
    wheelOffset: 0,
    selfCollision: false,
    collision: true,
    triangleCollision: false,
    speedo: true,
    enableHubcaps: false,
    disableMeshBreaking: false,
    disableHubMeshBreaking: false,
    hubTreadBeamSpring: hubK,
    hubTreadBeamDamp: 10,
    hubPeripheryBeamSpring: hubK,
    hubPeripheryBeamDamp: 10,
    hubSideBeamSpring: Math.round(hubK * 1.5),
    hubSideBeamDamp: 10,
    hubBeamDeform: 43600,
    hubBeamStrength: 78000,
    hubNodeWeight: round6(hubNode),
    hubNodeMaterial: '|NM_METAL',
    hubFrictionCoef: 0.5,
    enableTireReinfBeams: false,
    enableTireLbeams: true,
    enableTireSideReinfBeams: false,
    enableTreadReinfBeams: true,
    enableTirePeripheryReinfBeams: true,
    wheelSideBeamSpring: `$=$tirepressure_${A}*${round6(1167 * side)}*$tirestiffness_${A}`,
    wheelSideBeamDamp: 15,
    wheelSideBeamSpringExpansion: `$=${Math.round(481000 * side)}*$tirestiffness_${A}`,
    wheelSideBeamDampExpansion: 45,
    wheelSideTransitionZone: 0.12,
    wheelSideBeamPrecompression: 0.985,
    wheelReinfBeamSpring: `$=40000*$tirestiffness_${A}`,
    wheelReinfBeamDamp: 195,
    wheelReinfBeamDampCutoffHz: 500,
    wheelReinfBeamPrecompression: 0.98,
    wheelTreadBeamSpring: `$=41000*$tirestiffness_${A}`,
    wheelTreadBeamDamp: 110,
    wheelTreadBeamDampCutoffHz: 500,
    wheelTreadBeamPrecompression: 0.98,
    wheelTreadReinfBeamSpring: `$=181000*$tirestiffness_${A}`,
    wheelTreadReinfBeamDamp: 60,
    wheelTreadReinfBeamDampCutoffHz: 500,
    wheelTreadReinfBeamPrecompression: 0.98,
    wheelPeripheryBeamSpring: `$=41000*$tirestiffness_${A}`,
    wheelPeripheryBeamDamp: 35,
    wheelPeripheryBeamDampCutoffHz: 500,
    wheelPeripheryBeamPrecompression: 0.98,
    wheelPeripheryReinfBeamSpring: `$=131000*$tirestiffness_${A}`,
    wheelPeripheryReinfBeamDamp: 35,
    wheelPeripheryReinfBeamDampCutoffHz: 500,
    wheelPeripheryReinfBeamPrecompression: 0.98,
    wheelSideBeamDeform: 17000,
    wheelSideBeamStrength: 22000,
    wheelTreadBeamDeform: 13000,
    wheelTreadBeamStrength: 17000,
    wheelPeripheryBeamDeform: 55000,
    wheelPeripheryBeamStrength: 55000,
    nodeWeight: round6(tireNode),
    nodeMaterial: '|NM_RUBBER',
    pressurePSI: `$tirepressure_${A}`,
    dragCoef: 5,
    frictionCoef: `$tiregrip_${A}`,
    slidingFrictionCoef: `$=$tiregrip_${A}*0.97`,
    stribeckExponent: 1.5,
    treadCoef: tcomp.treadCoef ?? (tire.grip > 1.15 ? 0.2 : 0.55),
    noLoadCoef: `$tirenoload_${A}`,
    loadSensitivitySlope: `$tireloadsens_${A}`,
    fullLoadCoef: `$tirefullload_${A}`,
    softnessCoef: `$tiresoftness_${A}`,
    brakeTorque: A === 'F' ? `$=$brakestrength*${round6(total / 2)}*$brakebias${tf === 1 ? '' : `*${tf}`}` : `$=$brakestrength*${round6(total / 2)}*(1-$brakebias)${tf === 1 ? '' : `*${tf}`}`,
    parkingTorque: A === 'R' ? ch['brakes.handbrake'] : 0,
    brakeSpring: 150,
    brakeInputSplit: 1,
    brakeSplitCoef: 1,
    enableBrakeThermals: true,
    brakeDiameter: round6(discR * 2),
    brakeMass: round6(baseDiscMass(discR) * massFactor(hw)),
    brakeType: hw.kind === 'drum' ? 'drum' : hw.rotor === 'carbon_ceramic' ? 'carbon-ceramic-vented-disc' : hw.rotor === 'solid' ? 'disc' : 'vented-disc',
    rotorMaterial: hw.rotor === 'carbon_ceramic' && hw.kind === 'disc' ? 'carbon-ceramic' : 'steel',
    padMaterial: total > 9000 ? 'semi-race' : total > 6000 ? 'sport' : 'basic',
    brakeVentingCoef: ventingCoef(hw),
    enableABS: ch['brakes.abs'] === true,
    absSlipRatioTarget: 0.15
  };
  void av;
  const rows: unknown[] = [header];
  for (const c of corners) {
    const own: Props = { ...common, axleBeams: [`axle_${c.name}`] };
    if (driven && diffNode) {
      own['torqueCoupling:'] = diffNode;
      own['torqueArm:'] = c.k.up;
      own['torqueArm2:'] = c.k.n1;
    }
    if (axle === 'F') {
      own['steerAxisUp:'] = c.k.up;
      own['steerAxisDown:'] = c.k.low;
    }
    // node1 = outer, node2 = inner (vanilla convention); wheelDir = sign(node2.x - node1.x)
    rows.push([c.name, `wheel_${c.name}`, `tire_${c.name}`, c.k.n1, c.k.n2, 9999, c.k.arm, c.side === 'R' ? 1 : -1, own]);
  }
  return rows;
}

function rotateAbout(p: Vec3, c: Vec3, camber: number, toe: number): Vec3 {
  // camber: rotation about the longitudinal (y) axis; toe: about z. Signs are per side (handled by caller).
  let d = v3.sub(p, c);
  // camber (negative = top inward): rotate in x-z
  const cc = Math.cos(camber),
    sc = Math.sin(camber);
  d = [d[0] * cc - d[2] * sc, d[1], d[0] * sc + d[2] * cc];
  const ct = Math.cos(toe),
    st = Math.sin(toe);
  d = [d[0] * ct + d[1] * st, -d[0] * st + d[1] * ct, d[2]];
  return v3.add(c, d);
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;
