/** Package layout (engine bay, cabin, trunk, seats, driver eye ...) from the cage info and the final surface. */
import type { BodySurface, Box3, CarLayout } from '../core/contracts';
import type { Vec3 } from '../core/mesh';
import { num, str } from '../core/params';
import type { CageInfo } from './cage';
import type { SurfaceGrid } from './grid';

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** Lowest/highest z and half width of the surface around station y (from the grid). */
function sliceStats(g: SurfaceGrid, y0: number, y1: number) {
  let zTop = -Infinity,
    zBot = Infinity,
    half = 0;
  for (let k = 0; k < g.U * g.V; k++) {
    const y = g.pos[k * 3 + 1];
    if (y < y0 || y > y1) continue;
    zTop = Math.max(zTop, g.pos[k * 3 + 2]);
    zBot = Math.min(zBot, g.pos[k * 3 + 2]);
    half = Math.max(half, Math.abs(g.pos[k * 3]));
  }
  return { zTop, zBot, half };
}

/** Highest surface point above (x, y) near the centreline region: the inner roof / hood height. */
function topAt(g: SurfaceGrid, x: number, y: number, r = 0.12): number {
  let best = -Infinity;
  for (let k = 0; k < g.U * g.V; k++) {
    if (Math.abs(g.pos[k * 3 + 1] - y) > r || Math.abs(g.pos[k * 3] - x) > r) continue;
    best = Math.max(best, g.pos[k * 3 + 2]);
  }
  return best;
}

/** Headroom needed above each seat hip point (m). */
export const HEAD_ENVELOPE = 0.9;

export function computeLayout(info: CageInfo, g: SurfaceGrid, surface: Pick<BodySurface, 'raycast'>): CarLayout {
  const P = info.values;
  const n = (id: string) => num(P, id);
  let min: Vec3 = [Infinity, Infinity, Infinity],
    max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < g.pos.length; k += 3) {
    min = [Math.min(min[0], g.pos[k]), Math.min(min[1], g.pos[k + 1]), Math.min(min[2], g.pos[k + 2])];
    max = [Math.max(max[0], g.pos[k]), Math.max(max[1], g.pos[k + 1]), Math.max(max[2], g.pos[k + 2])];
  }
  const [fl, , rl] = info.wheels;
  const [aF, aR] = info.arches;
  const placement = str(P, 'layout.enginePlacement') as 'front' | 'mid' | 'rear';
  const central = str(P, 'layout.driverSide') === 'centre';
  const rhd = str(P, 'layout.driverSide') === 'rhd';
  const rows = Math.round(n('layout.seatRows'));
  const pins = info.pins;
  const floorZ = info.zb(0);
  const mid = sliceStats(g, -0.2, 0.2);
  const innerHalf = Math.max(0.35, Math.min(aF.xIn, aR.xIn, mid.half - 0.08));

  // cabin: firewall just behind the front wheels / cowl, to behind the last seat row
  const firewall = Math.max(pins.cowl - 0.04, aF.y + aF.ra + 0.05);
  const roofInner = (y: number) => topAt(g, 0, y) - 0.03;
  const seatZ = floorZ + clamp(0.12 + 0.22 * (n('size.height') - 0.9), 0.1, 0.45);
  const hipToHeel = 0.85;
  let driverY = Math.min(firewall + hipToHeel + 0.1, (pins.header + pins.roofEnd) / 2);
  const rowPitch = 0.82;
  // usable width at shoulder height inside the greenhouse (narrow canopies, tumblehome)
  const widthAt = (z0: number) => {
    let h = 0;
    for (let k = 0; k < g.U * g.V; k++) {
      const y = g.pos[k * 3 + 1],
        z = g.pos[k * 3 + 2];
      if (Math.abs(y - driverY) > 0.15 || Math.abs(z - z0) > 0.05) continue;
      h = Math.max(h, Math.abs(g.pos[k * 3]));
    }
    return h || innerHalf + 0.08;
  };
  const roofed = !info.open;
  const shoulderHalf = roofed ? Math.min(widthAt(seatZ + 0.5), widthAt(seatZ + 0.62)) : innerHalf + 0.08;
  const headHalf = roofed ? widthAt(Math.min(seatZ + 0.78, roofInner(driverY) - 0.05)) : innerHalf + 0.08;
  const cabinHalf = Math.max(0.3, Math.min(innerHalf, shoulderHalf - 0.06, headHalf + 0.1));
  const seatX = Math.min(0.38, Math.max(0.2, Math.min(innerHalf * 0.55, shoulderHalf - 0.28, headHalf - 0.13)));
  // --- seats: a row is placed only where the greenhouse has room for a person (hip + head envelope inside the
  // skin); rear rows may move forward / sit lower, otherwise they are dropped
  const up = (x: number, y: number, z: number) => {
    const h = surface.raycast([x, y, z], [0, 0, 1]);
    return h ? h.position[2] - z : Infinity;
  };
  const side = (x: number, y: number, z: number) => surface.raycast([x, y, z], [Math.sign(x) || 1, 0, 0]) !== null;
  const minHip = floorZ + 0.09;
  const fits = (x: number, y: number, hip: number) => {
    for (const yy of [y - 0.05, y + 0.12]) {
      if (roofed && up(x, yy, hip) < HEAD_ENVELOPE) return false;
      if (!roofed && up(x, yy, hip) < 0.3) return false; // under a deck / tonneau
      for (const sx of [x, -x]) {
        if (!side(sx, yy, hip + 0.45)) return false;
        if (roofed && !side(sx, yy, hip + 0.8)) return false;
      }
      if (!surface.raycast([x, yy, hip], [0, 0, -1])) return false;
    }
    return true;
  };
  const dx = central ? 0 : rhd ? -seatX : seatX;
  // driver row: under a low roof slide back toward the roof's high point, then lower the hip
  if (roofed) {
    const roomAt = (y: number) => Math.min(up(dx, y - 0.05, minHip), up(dx, y + 0.12, minHip));
    let best = driverY,
      bestRoom = roomAt(driverY);
    for (let k = 1; k <= 8 && bestRoom < HEAD_ENVELOPE + (seatZ - minHip); k++) {
      const y = driverY + k * 0.05;
      if (y > pins.roofEnd - 0.2) break;
      const r = roomAt(y);
      if (r > bestRoom + 0.005) {
        best = y;
        bestRoom = r;
      }
    }
    driverY = best;
  }
  let hip0 = seatZ;
  if (roofed) {
    const room = Math.min(up(dx, driverY - 0.05, hip0), up(dx, driverY + 0.12, hip0));
    if (room < HEAD_ENVELOPE) hip0 = Math.max(minHip, hip0 - (HEAD_ENVELOPE - room) - 0.005);
  }
  const seats: Vec3[] = [
    [dx, driverY, hip0],
    ...(!central ? [[-dx, driverY, hip0] as Vec3] : [])
  ];
  let prevY = driverY;
  for (let r = 1; r < rows; r++) {
    let placed: Vec3 | null = null;
    for (const pitch of [rowPitch, 0.76, 0.7]) {
      const y = prevY + pitch;
      if (!roofed && y + 0.3 > pins.roofEnd) break;
      for (let hip = seatZ + 0.03; hip >= minHip - 1e-9 && !placed; hip -= 0.04) if (fits(dx, y, hip)) placed = [dx, y, hip];
      if (placed) break;
    }
    if (!placed) break;
    seats.push(placed);
    if (!central) seats.push([-placed[0], placed[1], placed[2]]);
    prevY = placed[1];
  }
  const lastSeatY = prevY;
  const cabinRear = lastSeatY + 0.35;
  const cabinTop = info.open ? hip0 + 0.75 : Math.max(hip0 + 0.6, roofInner(driverY));
  // keep the box behind the windscreen base and ahead of the rear glass / cab back
  const cabinEnd = Math.min(cabinRear, roofed ? Math.max(lastSeatY + 0.15, pins.roofEnd + 0.25 * (pins.deckStart - pins.roofEnd)) : pins.roofEnd);
  const cabin: Box3 = { min: [-cabinHalf, firewall, floorZ], max: [cabinHalf, Math.max(cabinEnd, lastSeatY + 0.15), cabinTop] };

  const eyeZ = info.open ? seats[0][2] + 0.68 : Math.max(seats[0][2] + 0.4, Math.min(seats[0][2] + 0.68, roofInner(driverY) - 0.08));
  const driverEye: Vec3 = [seats[0][0], driverY + 0.1, eyeZ];
  const steeringWheel: Vec3 = [seats[0][0], driverY - 0.48, seats[0][2] + 0.38];

  // engine bay and trunk
  const bayHalf = Math.max(0.25, Math.min(aF.xIn, aR.xIn, ...(info.openWheels ? [mid.half - 0.025] : [])) - 0.02);
  const hoodAt = (y: number) => topAt(g, 0, y, 0.15) - 0.04;
  let engineBay: Box3;
  let trunk: Box3;
  let firewallY: number;
  const front0 = info.yF + 0.18,
    rear1 = info.yR - 0.15;
  if (placement === 'front') {
    const y0 = Math.min(front0, firewall - 0.4);
    engineBay = { min: [-bayHalf, y0, floorZ + 0.05], max: [bayHalf, firewall, Math.max(floorZ + 0.35, hoodAt((y0 + firewall) / 2))] };
    firewallY = engineBay.max[1];
    const t0 = cabinRear + 0.02;
    trunk = { min: [-bayHalf, Math.min(t0, rear1 - 0.25), floorZ + 0.08], max: [bayHalf, rear1, Math.max(floorZ + 0.35, info.heights.deck - 0.05)] };
  } else if (placement === 'mid') {
    const y0 = cabinRear + 0.02;
    const y1 = Math.min(rear1, Math.max(y0 + 0.5, aR.y + 0.35));
    engineBay = { min: [-bayHalf, y0, floorZ + 0.05], max: [bayHalf, y1, Math.max(floorZ + 0.35, hoodAt((y0 + y1) / 2))] };
    firewallY = engineBay.min[1];
    trunk = { min: [-bayHalf, front0, floorZ + 0.1], max: [bayHalf, Math.max(front0 + 0.25, firewall - 0.05), Math.max(floorZ + 0.3, hoodAt(firewall - 0.4))] };
  } else {
    const y0 = Math.max(cabinRear + 0.02, aR.y - 0.25);
    const y1 = Math.min(max[1] - 0.08, Math.max(y0 + 0.4, rear1));
    engineBay = { min: [-bayHalf, y0, floorZ + 0.05], max: [bayHalf, y1, Math.max(floorZ + 0.35, hoodAt((y0 + y1) / 2))] };
    firewallY = engineBay.min[1];
    trunk = { min: [-bayHalf, front0, floorZ + 0.1], max: [bayHalf, Math.max(front0 + 0.25, firewall - 0.05), Math.max(floorZ + 0.3, hoodAt(firewall - 0.4))] };
  }

  return {
    length: max[1] - min[1],
    width: max[0] - min[0],
    height: max[2],
    wheelbase: rl.y - fl.y,
    frontAxleY: fl.y,
    rearAxleY: rl.y,
    trackFront: fl.x * 2,
    trackRear: rl.x * 2,
    wheelRadiusFront: fl.radius,
    wheelRadiusRear: rl.radius,
    wheelWidthFront: fl.width,
    wheelWidthRear: rl.width,
    hubZFront: fl.z,
    hubZRear: rl.z,
    floorZ,
    engineBay,
    cabin,
    trunk,
    firewallY,
    seats,
    driverEye,
    steeringWheel,
    enginePlacement: placement
  };
}
