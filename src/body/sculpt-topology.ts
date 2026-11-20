/** Shared sculpt storage topology; independent of the builder and layer composition. */
import { NS, RING } from './cage';

export const SCULPT_LEVEL = 2;
export const TOPOLOGY = `cw-body-1:${NS}x${RING}:L${SCULPT_LEVEL}`;
export const gridSize = (level: number) => ({ U: (NS - 1) * (1 << level) + 1, V: RING * (1 << level) });
const size = gridSize(SCULPT_LEVEL);
export const SCULPT_VERTEX_COUNT = size.U * size.V;
