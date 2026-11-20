/** Open-wheel packaging uses the existing 42x26 cage, but none of its arch roles. */
import type { Values } from '../core/design';
import { tireDims } from '../core/wheels';
import { num, str } from '../core/params';

export const openWheels = (v: Values) => ['open', 'cycle_fenders'].includes(str(v, 'layout.wheels'));

/** Inboard of the tyre's ±24° swept envelope, including a small mesh/flange margin. */
export function tubHalfWidth(v: Values, wheels: Values): number {
  const f = tireDims(wheels, 'front'), r = tireDims(wheels, 'rear');
  return Math.max(0.12, Math.min(
    num(v, 'size.trackFront') / 2 - f.width / 2 - Math.sin(24 * Math.PI / 180) * f.radius - 0.035,
    num(v, 'size.trackRear') / 2 - r.width / 2 - 0.06
  ));
}

export function constrainTub(pos: Float32Array | Float64Array, half: number): void {
  for (let i = 0; i < pos.length; i += 3) pos[i] = Math.max(-half, Math.min(half, pos[i]));
}
